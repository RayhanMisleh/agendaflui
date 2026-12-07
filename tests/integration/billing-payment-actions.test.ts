import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import {
  cancelPayment,
  receivePaymentInCash,
  refundPayment,
  restorePayment,
  undoPaymentInCash,
  updatePaymentDueOrValue,
} from '@/server/domain/platform/billing/payment-actions'
import { billingKpis } from '@/server/domain/platform/billing/queries'
import { IntegrationError, setIntegrationsForTests, type AsaasGateway } from '@/server/integrations'
import { dbDateToLocal } from '@/server/time'
import { resetDb } from '../setup/db'
import { cenaCobranca, type CenaCobranca } from '../setup/billing'
import { domainError } from '../setup/expect'
import { makePlatformAdmin } from '../setup/factories'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

const NOW = new Date('2026-12-07T15:00:00Z')

let admin: PlatformAdminActor
let adminId: string
let c: CenaCobranca
let base = 0

const chamadas = (op: string) => c.fake.calls.filter((x) => x.op === op)
const mes = () => prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })
const v = async () => ({ version: (await mes()).version })

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  adminId = a.id
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
  c = await cenaCobranca()
  base = c.fake.calls.length
})
afterEach(() => setIntegrationsForTests(null))

describe('receber em dinheiro e desfazer', () => {
  test('receber: RECEIVED_IN_CASH, paidAt e auditoria sem segredo', async () => {
    await receivePaymentInCash(admin, c.paymentId, { paymentDate: '2026-12-07', valueCents: 9900, ...(await v()) }, NOW)
    expect(chamadas('receiveInCash')[0]?.args).toMatchObject({ id: c.asaasPaymentId, paymentDate: '2026-12-07', valueCents: 9900 })
    const p = await mes()
    expect(p.status).toBe('RECEIVED_IN_CASH')
    expect(p.paidAt).not.toBeNull()
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'billing.payment_received_in_cash' } })
    expect(log).toMatchObject({ businessId: c.business.id, actorId: adminId, targetId: c.paymentId })
    expect(log.metadata).toEqual({ paymentDate: '2026-12-07', valueCents: 9900 })
    const ev = await prisma.billingEvent.findFirstOrThrow({ where: { source: 'SYNTHETIC' } })
    expect(ev.processedAt).not.toBeNull()
  })

  test('recebido em dinheiro com data do mês anterior conta no mês do pagamento, não no do processamento', async () => {
    const depois = new Date('2027-02-02T15:00:00Z')
    await receivePaymentInCash(admin, c.paymentId, { paymentDate: '2027-01-31', valueCents: 9900, ...(await v()) }, depois)
    expect((await mes()).paidAt).toEqual(new Date('2027-01-31T03:00:00Z'))
    expect((await billingKpis(admin, new Date('2027-01-31T20:00:00Z'))).receivedMonthCents).toBe(9900)
    expect((await billingKpis(admin, depois)).receivedMonthCents).toBe(0)
  })

  test('data futura é recusada no campo e nada chega ao Asaas', async () => {
    const e = await domainError(receivePaymentInCash(admin, c.paymentId, { paymentDate: '2026-12-08', valueCents: 9900, ...(await v()) }, NOW))
    expect(e.fields).toHaveProperty('paymentDate')
    expect(c.fake.calls).toHaveLength(base)
  })

  test('desfazer volta o mês para PENDING; só vale para RECEIVED_IN_CASH', async () => {
    const e = await domainError(undoPaymentInCash(admin, c.paymentId, await v(), NOW))
    expect(e.reason).toBe('billing_invalid_state')
    await receivePaymentInCash(admin, c.paymentId, { paymentDate: '2026-12-07', valueCents: 9900, ...(await v()) }, NOW)
    await undoPaymentInCash(admin, c.paymentId, await v(), NOW)
    const p = await mes()
    expect(p.status).toBe('PENDING')
    expect(p.paidAt).toBeNull()
    expect(chamadas('undoReceiveInCash')).toHaveLength(1)
  })

  test('mês já pago não pode ser recebido de novo', async () => {
    await receivePaymentInCash(admin, c.paymentId, { paymentDate: '2026-12-07', valueCents: 9900, ...(await v()) }, NOW)
    const e = await domainError(receivePaymentInCash(admin, c.paymentId, { paymentDate: '2026-12-07', valueCents: 9900, ...(await v()) }, NOW))
    expect(e.reason).toBe('billing_invalid_state')
    expect(chamadas('receiveInCash')).toHaveLength(1)
  })
})

describe('estornar', () => {
  test('recebido em dinheiro: billing_invalid_state, sem chamar o Asaas', async () => {
    await receivePaymentInCash(admin, c.paymentId, { paymentDate: '2026-12-07', valueCents: 9900, ...(await v()) }, NOW)
    const e = await domainError(refundPayment(admin, c.paymentId, await v(), NOW))
    expect(e.reason).toBe('billing_invalid_state')
    expect(chamadas('refundPayment')).toHaveLength(0)
  })

  test('em aberto também não estorna', async () => {
    expect((await domainError(refundPayment(admin, c.paymentId, await v(), NOW))).reason).toBe('billing_invalid_state')
  })

  test('RECEIVED: o Asaas recebe o estorno e o mês continua RECEIVED enquanto o GET mostra estorno em andamento', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED', paidDate: '2026-12-07' })
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status: 'RECEIVED', paidAt: NOW } })
    const original = c.fake.refundPayment.bind(c.fake)
    const gateway: AsaasGateway = {
      ...c.fake,
      refundPayment: async (creds, id) => {
        await original(creds, id)
        c.fake.setPayment(id, { status: 'REFUND_IN_PROGRESS', refundedCents: 0 })
      },
    }
    setIntegrationsForTests({ asaas: gateway })
    await refundPayment(admin, c.paymentId, await v(), NOW)
    expect(chamadas('refundPayment')).toHaveLength(1)
    expect((await mes()).status).toBe('RECEIVED')
    expect(await prisma.auditLog.count({ where: { action: 'billing.payment_refunded' } })).toBe(1)
  })

  test('RECEIVED com estorno concluído no GET vira REFUNDED', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status: 'CONFIRMED', paidAt: NOW } })
    c.fake.setPayment(c.asaasPaymentId, { status: 'CONFIRMED' })
    await refundPayment(admin, c.paymentId, await v(), NOW)
    expect((await mes()).status).toBe('REFUNDED')
  })
})

describe('cancelar e restaurar um mês', () => {
  test('cancelar: CANCELED; restaurar: PENDING', async () => {
    await cancelPayment(admin, c.paymentId, await v(), NOW)
    expect((await mes()).status).toBe('CANCELED')
    expect(chamadas('deletePayment')).toHaveLength(1)
    await restorePayment(admin, c.paymentId, await v(), NOW)
    expect((await mes()).status).toBe('PENDING')
    expect(chamadas('restorePayment')).toHaveLength(1)
    expect(await prisma.auditLog.count({ where: { action: { in: ['billing.payment_canceled', 'billing.payment_restored'] } } })).toBe(2)
  })

  test('restaurar um mês em aberto ou de assinatura cancelada é recusado', async () => {
    expect((await domainError(restorePayment(admin, c.paymentId, await v(), NOW))).reason).toBe('billing_invalid_state')
    await cancelPayment(admin, c.paymentId, await v(), NOW)
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { status: 'CANCELED' } })
    expect((await domainError(restorePayment(admin, c.paymentId, await v(), NOW))).reason).toBe('billing_invalid_state')
    expect(chamadas('restorePayment')).toHaveLength(0)
  })
})

describe('alterar vencimento e valor', () => {
  test('sábado vai para segunda, com aviso', async () => {
    const r = await updatePaymentDueOrValue(admin, c.paymentId, { dueDate: '2026-12-12', ...(await v()) }, NOW)
    expect(r.notice).toBe('Vencimento ajustado para segunda, 14/12/2026 (dia útil).')
    expect(dbDateToLocal((await mes()).dueDate)).toBe('2026-12-14')
    expect(chamadas('updatePayment')[0]?.args).toMatchObject({ dueDate: '2026-12-14' })
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'billing.payment_updated' } })
    expect(log.metadata).toEqual({ fromDueDate: '2026-12-10', fromValueCents: 9900, toDueDate: '2026-12-14' })
  })

  test('dia útil e valor: sem aviso, valor novo gravado', async () => {
    const r = await updatePaymentDueOrValue(admin, c.paymentId, { dueDate: '2026-12-15', valueCents: 12000, ...(await v()) }, NOW)
    expect(r.notice).toBeNull()
    const p = await mes()
    expect(p.valueCents).toBe(12000)
    expect(dbDateToLocal(p.dueDate)).toBe('2026-12-15')
  })

  test('data passada, nada informado e mês pago são recusados sem chamar o Asaas', async () => {
    expect((await domainError(updatePaymentDueOrValue(admin, c.paymentId, { dueDate: '2026-12-06', ...(await v()) }, NOW))).fields).toHaveProperty('dueDate')
    expect((await domainError(updatePaymentDueOrValue(admin, c.paymentId, { ...(await v()) }, NOW))).code).toBe('validation')
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status: 'RECEIVED' } })
    expect((await domainError(updatePaymentDueOrValue(admin, c.paymentId, { valueCents: 5000, ...(await v()) }, NOW))).reason).toBe('billing_invalid_state')
    expect(c.fake.calls).toHaveLength(base)
  })
})

describe('versão, Asaas e permissões', () => {
  test('versão velha: stale_version e nenhuma chamada ao Asaas', async () => {
    const e = await domainError(cancelPayment(admin, c.paymentId, { version: 99 }, NOW))
    expect(e.reason).toBe('stale_version')
    expect(c.fake.calls).toHaveLength(base)
    expect((await mes()).status).toBe('PENDING')
  })

  test('falha do Asaas: billing_gateway, nada muda nem é auditado', async () => {
    c.fake.failNext('deletePayment', new IntegrationError('unavailable', 'fora do ar'))
    const e = await domainError(cancelPayment(admin, c.paymentId, await v(), NOW))
    expect(e.reason).toBe('billing_gateway')
    expect((await mes()).status).toBe('PENDING')
    expect(await prisma.auditLog.count({ where: { action: 'billing.payment_canceled' } })).toBe(0)
    expect(await prisma.billingEvent.count()).toBe(0)
  })

  test('recusa do Asaas vira billing_invalid_state com a nossa mensagem', async () => {
    c.fake.failNext('deletePayment', new IntegrationError('rejected', 'O Asaas recusou o pedido.'))
    const e = await domainError(cancelPayment(admin, c.paymentId, await v(), NOW))
    expect(e.reason).toBe('billing_invalid_state')
    expect(e.message).toBe('O Asaas recusou o pedido.')
  })

  test('falha ao aplicar depois do Asaas mudar não chega ao admin: evento fica pendente', async () => {
    const original = c.fake.getPayment.bind(c.fake)
    let n = 0
    setIntegrationsForTests({
      asaas: {
        ...c.fake,
        getPayment: async (creds, id) => {
          if (++n === 1) throw new IntegrationError('unavailable', 'fora do ar')
          return original(creds, id)
        },
      },
    })
    await cancelPayment(admin, c.paymentId, await v(), NOW)
    expect(chamadas('deletePayment')).toHaveLength(1)
    expect((await prisma.billingEvent.findFirstOrThrow()).processedAt).toBeNull()
    expect(await prisma.auditLog.count({ where: { action: 'billing.payment_canceled' } })).toBe(1)
  })

  test('mês inexistente e quem não é admin', async () => {
    expect((await domainError(cancelPayment(admin, '00000000-0000-4000-8000-000000000000', { version: 1 }, NOW))).code).toBe('not_found')
    const intruso = { kind: 'system' } as unknown as PlatformAdminActor
    expect((await domainError(cancelPayment(intruso, c.paymentId, { version: 1 }, NOW))).code).toBe('forbidden')
  })
})

describe('depois do Asaas nada vira erro para o admin', () => {
  test('admin desativado entre a chamada e a gravação: a ação volta sem erro', async () => {
    const orig = c.fake.receiveInCash.bind(c.fake)
    c.fake.receiveInCash = async (...a) => {
      await prisma.platformAdmin.update({ where: { id: adminId }, data: { active: false } })
      return orig(...a)
    }
    await expect(receivePaymentInCash(admin, c.paymentId, { paymentDate: '2026-12-07', valueCents: 9900, ...(await v()) }, NOW)).resolves.toBeUndefined()
    expect(chamadas('receiveInCash')).toHaveLength(1)
  })
})
