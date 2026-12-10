import { beforeEach, describe, expect, test } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import type { BillingPaymentStatus, Business } from '@/server/db/generated/client'
import {
  billingAlert,
  billingKpis,
  billingOverview,
  billingSituations,
  businessBilling,
  decodePaymentCursor,
  encodePaymentCursor,
  listPayments,
  paidWhileSuspendedFor,
} from '@/server/domain/platform/billing/queries'
import { localToDbDate } from '@/server/time'
import { resetDb } from '../setup/db'
import { domainError } from '../setup/expect'
import { makeBusiness, makePlatformAdmin, makeUser } from '../setup/factories'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

// Segunda-feira, 15/03/2027 (São Paulo).
const NOW = new Date('2027-03-15T12:00:00Z')

let admin: PlatformAdminActor
let seq = 0

type Mes = { due: string; status?: BillingPaymentStatus; value?: number; created?: string; paidAt?: Date; original?: string }

async function loja(
  nome: string,
  o: { status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED'; owner?: { name: string; phone: string | null } | null; phone?: string | null; paused?: boolean; sub?: 'ACTIVE' | 'CANCELED' | 'CANCEL_FAILED' | null; value?: number; meses?: Mes[] } = {},
): Promise<Business> {
  const business = await makeBusiness({ name: nome, searchName: nome.toLowerCase(), status: o.status ?? 'ACTIVE', phone: o.phone ?? null })
  if (o.owner) {
    const user = await makeUser({ name: o.owner.name, phone: o.owner.phone })
    await prisma.membership.create({ data: { businessId: business.id, userId: user.id, role: 'OWNER' } })
  }
  if (o.sub === null) return business
  seq += 1
  await prisma.billingCustomer.create({ data: { businessId: business.id, environment: 'SANDBOX', asaasCustomerId: `cus_${seq}`, document: '12345678909', publicToken: `token${seq}` } })
  const sub = await prisma.billingSubscription.create({
    data: { businessId: business.id, status: o.sub ?? 'ACTIVE', valueCents: o.value ?? 9900, firstDueDate: localToDbDate('2027-01-10'), method: 'PIX' },
  })
  for (const m of o.meses ?? []) {
    seq += 1
    await prisma.billingPayment.create({
      data: {
        businessId: business.id,
        subscriptionId: sub.id,
        asaasPaymentId: `pay_${seq}`,
        dueDate: localToDbDate(m.due),
        originalDueDate: localToDbDate(m.original ?? m.due),
        valueCents: m.value ?? 9900,
        status: m.status ?? 'PENDING',
        billingType: 'PIX',
        paidAt: m.paidAt ?? null,
        createdAt: new Date(`${m.created ?? '2027-02-01'}T12:00:00Z`),
      },
    })
  }
  return business
}

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
})

/** Quatro lojas: em dia, vence em 2 dias, vencida há 12 dias (com um mês mais velho) e arquivada vencida. */
async function cena() {
  await prisma.billingSettings.create({ data: { id: 1 } })
  const emDia = await loja('Em Dia', { owner: { name: 'Ana Souza', phone: '5511911110000' }, value: 5000, meses: [{ due: '2027-04-05', value: 5000 }] })
  const venceLogo = await loja('Vence Logo', { owner: { name: 'Bia Lima', phone: '5511922220000' }, meses: [{ due: '2027-03-17' }] })
  const vencida = await loja('Vencida', { value: 12000, meses: [{ due: '2027-03-03', value: 12000, created: '2027-02-01' }] })
  const arquivada = await loja('Arquivada', { status: 'ARCHIVED', value: 7000, meses: [{ due: '2027-02-03', value: 7000 }] })
  return { emDia, venceLogo, vencida, arquivada }
}

describe('billingKpis', () => {
  test('sem nada: zeros e inadimplência nula', async () => {
    expect(await billingKpis(admin, NOW)).toEqual({ toReceiveMonthCents: 0, receivedMonthCents: 0, overdueCents: 0, mrrCents: 0, delinquencyPct: null, next7DaysCents: 0 })
  })

  test('arquivada fica fora; vencido só da vencida; inadimplência = vencido / (vencido + recebido)', async () => {
    await cena()
    await loja('Pagou', { value: 3000, meses: [{ due: '2027-03-05', status: 'RECEIVED', value: 3000, paidAt: new Date('2027-03-04T15:00:00Z') }] })
    const k = await billingKpis(admin, NOW)
    expect(k.overdueCents).toBe(12000)
    expect(k.receivedMonthCents).toBe(3000)
    expect(k.toReceiveMonthCents).toBe(9900)
    expect(k.next7DaysCents).toBe(9900)
    expect(k.mrrCents).toBe(5000 + 9900 + 12000 + 3000)
    expect(k.delinquencyPct).toBe(80)
  })

  test('recebido no mês usa o vencimento quando não há paidAt e ignora outro mês', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    await loja('A', { meses: [{ due: '2027-03-01', status: 'RECEIVED_IN_CASH', value: 1000 }, { due: '2027-02-27', status: 'RECEIVED', value: 2000, paidAt: new Date('2027-02-27T15:00:00Z') }] })
    expect((await billingKpis(admin, NOW)).receivedMonthCents).toBe(1000)
  })
})

describe('listPayments', () => {
  test('pagina 45 meses em 40 + 5, sem repetir', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const meses: Mes[] = Array.from({ length: 45 }, (_, i) => {
      const total = 2023 * 12 + i
      return { due: `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-10`, status: 'RECEIVED' as const }
    })
    await loja('Antiga', { meses })
    const p1 = await listPayments(admin, { tab: 'all' }, null, NOW)
    expect(p1.rows).toHaveLength(40)
    expect(p1.nextCursor).not.toBeNull()
    const p2 = await listPayments(admin, { tab: 'all' }, p1.nextCursor, NOW)
    expect(p2.rows).toHaveLength(5)
    expect(p2.nextCursor).toBeNull()
    const ids = new Set([...p1.rows, ...p2.rows].map((r) => r.paymentId))
    expect(ids.size).toBe(45)
    const due = [...p1.rows, ...p2.rows].map((r) => r.dueDate)
    expect(due).toEqual([...due].sort().reverse())
  })

  test('cursor adulterado: Cursor inválido', async () => {
    for (const c of ['x', 'AAAA', Buffer.from('2027-13-40|abc').toString('base64url'), Buffer.from('2027-03-01|00000000-0000-4000-8000-000000000000|x').toString('base64url'), '***']) {
      const e = await domainError(listPayments(admin, { tab: 'all' }, c, NOW))
      expect([e.code, e.message]).toEqual(['validation', 'Cursor inválido.'])
    }
    expect(decodePaymentCursor(encodePaymentCursor('2027-03-01', '00000000-0000-4000-8000-000000000000'))).toEqual({ dueDate: '2027-03-01', id: '00000000-0000-4000-8000-000000000000' })
  })

  test('aba vencidas usa o vencido efetivo (PENDING com data passada entra) e mostra status efetivo', async () => {
    await cena()
    const r = await listPayments(admin, { tab: 'overdue' }, null, NOW)
    expect(r.rows.map((x) => [x.businessName, x.status])).toEqual([['Vencida', 'OVERDUE']])
    const pend = await listPayments(admin, { tab: 'all', status: 'PENDING' }, null, NOW)
    expect(pend.rows.map((x) => x.businessName).sort()).toEqual(['Em Dia', 'Vence Logo'])
    const ove = await listPayments(admin, { tab: 'all', status: 'OVERDUE' }, null, NOW)
    expect(ove.rows.map((x) => x.businessName)).toEqual(['Vencida'])
  })

  test('filtro de forma lê a forma da mensalidade (Boleto com Pix grava o mês como BOLETO)', async () => {
    const comBoletoPix = await loja('Boleto Pix', { meses: [{ due: '2027-03-20' }] })
    await prisma.billingSubscription.updateMany({ where: { businessId: comBoletoPix.id }, data: { method: 'PIX_BOLETO' } })
    await prisma.billingPayment.updateMany({ where: { businessId: comBoletoPix.id }, data: { billingType: 'BOLETO' } })
    const names = async (f: Parameters<typeof listPayments>[1]) => (await listPayments(admin, f, null, NOW)).rows.map((x) => x.businessName).sort()
    expect(await names({ tab: 'all', method: 'PIX_BOLETO' })).toEqual(['Boleto Pix'])
    expect(await names({ tab: 'all', method: 'BOLETO' })).toEqual([])
    expect(await names({ tab: 'all', method: 'PIX' })).toEqual([])
  })

  test('filtros: busca, forma, intervalo, kpi e aba paga; arquivada nunca aparece', async () => {
    await cena()
    await loja('Paga', { owner: { name: 'Carlos Dias', phone: null }, meses: [{ due: '2027-03-05', status: 'RECEIVED', paidAt: new Date('2027-03-05T15:00:00Z') }] })
    const names = async (f: Parameters<typeof listPayments>[1]) => (await listPayments(admin, f, null, NOW)).rows.map((x) => x.businessName).sort()
    expect(await names({ tab: 'all' })).not.toContain('Arquivada')
    expect(await names({ tab: 'all', search: 'carlos' })).toEqual(['Paga'])
    expect(await names({ tab: 'all', search: 'vence' })).toEqual(['Vence Logo'])
    expect(await names({ tab: 'all', method: 'BOLETO' })).toEqual([])
    expect(await names({ tab: 'all', dueFrom: '2027-03-10', dueTo: '2027-03-31' })).toEqual(['Vence Logo'])
    expect(await names({ tab: 'all', kpi: 'received' })).toEqual(['Paga'])
    expect(await names({ tab: 'all', kpi: 'toReceive' })).toEqual(['Vence Logo'])
    expect(await names({ tab: 'paid' })).toEqual(['Paga'])
    expect(await names({ tab: 'payable' })).toEqual(['Vence Logo', 'Vencida'])
    expect((await domainError(listPayments(admin, { tab: 'all', dueFrom: '2027-99-01' }, null, NOW))).code).toBe('validation')
  })

  test('kpi overdue traz só o vencido; kpi next7 só o que vence em até 7 dias', async () => {
    await cena()
    const ven = await listPayments(admin, { tab: 'all', kpi: 'overdue' }, null, NOW)
    expect(ven.rows.map((r) => r.businessName)).toEqual(['Vencida'])
    const prox = await listPayments(admin, { tab: 'all', kpi: 'next7' }, null, NOW)
    expect(prox.rows.map((r) => r.businessName)).toEqual(['Vence Logo'])
  })

  test('linha traz mês, dono e forma', async () => {
    await cena()
    const row = (await listPayments(admin, { tab: 'all', search: 'Vence Logo' }, null, NOW)).rows[0]
    expect(row).toMatchObject({ businessName: 'Vence Logo', ownerName: 'Bia Lima', month: 'mar/2027', valueCents: 9900, method: 'PIX' })
  })
})

describe('billingSituations', () => {
  test('em dia, vence em X dias, vencida há X dias e sem cobrança', async () => {
    const c = await cena()
    const sem = await loja('Sem', { sub: null })
    const s = await billingSituations(admin, [c.emDia.id, c.venceLogo.id, c.vencida.id, c.arquivada.id, sem.id, 'lixo'], NOW)
    expect(s[c.emDia.id]).toEqual({ kind: 'ok', days: null })
    expect(s[c.venceLogo.id]).toEqual({ kind: 'due_soon', days: 2 })
    expect(s[c.vencida.id]).toEqual({ kind: 'overdue', days: 12 })
    expect(s[sem.id]).toEqual({ kind: 'none', days: null })
    expect(s.lixo).toBeUndefined()
    expect(await billingSituations(admin, [], NOW)).toEqual({})
  })
})

describe('businessBilling', () => {
  test('cobrança ativa sem plano (antiga): meses com ações, linha do tempo e dono', async () => {
    const c = await cena()
    await prisma.business.update({ where: { id: c.venceLogo.id }, data: { document: '12345678909' } })
    await prisma.billingSettings.update({ where: { id: 1 }, data: { apiKeyEnc: 'x' } })
    await prisma.billingSubscription.updateMany({ where: { businessId: c.venceLogo.id }, data: { fineBp: 200, interestMonthBp: 100 } })
    const b = await businessBilling(admin, c.venceLogo.id, NOW)
    expect(b.settingsConnected).toBe(true)
    expect(b.subscription).toMatchObject({ status: 'ACTIVE', valueCents: 9900, dueDay: 10, method: 'PIX', cycle: 'MONTHLY', planName: null, commitmentMonths: 0, commitmentUntil: null, commitmentActive: false, nextDueDate: '2027-03-17', fineBp: 200, interestMonthBp: 100 })
    expect(b.publicUrl).toContain('/pagar/token')
    expect(b.situation).toEqual({ kind: 'due_soon', days: 2 })
    expect(b.payments).toHaveLength(1)
    expect(b.payments[0]).toMatchObject({ month: 'mar/2027', actions: ['edit', 'cash', 'cancel'], upcoming: false, version: 1 })
    expect(b.timeline.map((t) => t.label)).toContain('Mês de mar/2027 gerado')
    expect(b.owner).toEqual({ name: 'Bia Lima', email: expect.any(String), phone: '5511922220000' })
    expect(b.document).toBe('12345678909')
    expect(b.businessVersion).toBe(1)
    expect(b.attachedPlanId).toBeNull()
    expect(b.alertCancelFailed).toBe(false)
    expect(b.paidWhileSuspended).toBe(false)
  })

  test('cobrança com plano traz a cópia do plano, a fidelidade em vigor e o plano da conta', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const plano = await prisma.billingPlan.create({ data: { name: 'Anual', valueCents: 89000, cycle: 'YEARLY', method: 'PIX_CARD', commitmentMonths: 12 } })
    const l = await loja('Com Plano', { meses: [{ due: '2027-03-20' }] })
    await prisma.business.update({ where: { id: l.id }, data: { billingPlanId: plano.id } })
    await prisma.billingSubscription.updateMany({ where: { businessId: l.id }, data: { planId: plano.id, planName: 'Anual', cycle: 'YEARLY', commitmentMonths: 12, firstDueDate: localToDbDate('2027-01-10') } })
    const b = await businessBilling(admin, l.id, NOW)
    expect(b.attachedPlanId).toBe(plano.id)
    expect(b.subscription).toMatchObject({ planName: 'Anual', cycle: 'YEARLY', commitmentMonths: 12, commitmentUntil: '2028-01-10', commitmentActive: true })
  })

  test('ações por status, próxima mensalidade e loja suspensa que pagou', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Suspensa', {
      status: 'SUSPENDED',
      meses: [{ due: '2027-02-10', status: 'RECEIVED' }, { due: '2027-01-10', status: 'RECEIVED_IN_CASH' }, { due: '2026-12-10', status: 'CANCELED' }, { due: '2027-04-10' }],
    })
    const b = await businessBilling(admin, l.id, NOW)
    const by = (due: string) => b.payments.find((p) => p.dueDate === due)
    expect(by('2027-02-10')?.actions).toEqual(['refund'])
    expect(by('2027-01-10')?.actions).toEqual(['undoCash'])
    expect(by('2026-12-10')?.actions).toEqual(['restore'])
    expect(by('2027-04-10')).toMatchObject({ upcoming: true, actions: ['edit', 'cash', 'cancel'] })
    expect(b.paidWhileSuspended).toBe(true)
  })

  test('linha do tempo traz eventos do Asaas da loja (pelo mês e pela assinatura), com rótulo; de outra loja, não', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const a = await loja('Loja A', { meses: [{ due: '2027-03-17' }] })
    const b = await loja('Loja B', { meses: [{ due: '2027-03-17' }] })
    const pa = await prisma.billingPayment.findFirstOrThrow({ where: { businessId: a.id } })
    const pb = await prisma.billingPayment.findFirstOrThrow({ where: { businessId: b.id } })
    await prisma.billingSubscription.updateMany({ where: { businessId: a.id }, data: { asaasSubscriptionId: 'sub_a' } })
    const ev = (eventId: string, type: string, payload: object, receivedAt: string, source: 'WEBHOOK' | 'SYNTHETIC' = 'WEBHOOK') =>
      prisma.billingEvent.create({ data: { eventId, type, payload, receivedAt: new Date(receivedAt), source } })
    await ev('e1', 'PAYMENT_RECEIVED', { event: 'PAYMENT_RECEIVED', payment: { id: pa.asaasPaymentId } }, '2027-03-14T10:00:00Z')
    await ev('e2', 'PAYMENT_OVERDUE', { event: 'PAYMENT_OVERDUE', payment: { id: pb.asaasPaymentId } }, '2027-03-14T11:00:00Z')
    await ev('e3', 'SUBSCRIPTION_UPDATED', { event: 'SUBSCRIPTION_UPDATED', subscription: { id: 'sub_a' } }, '2027-03-14T12:00:00Z')
    await ev('synthetic:1', 'PAYMENT_UPDATED', { event: 'PAYMENT_UPDATED', payment: { id: pa.asaasPaymentId } }, '2027-03-14T13:00:00Z', 'SYNTHETIC')
    await ev('e5', 'PAYMENT_XYZ', { event: 'PAYMENT_XYZ', payment: { id: pa.asaasPaymentId } }, '2027-03-14T14:00:00Z')
    const labels = (await businessBilling(admin, a.id, NOW)).timeline.map((t) => t.label)
    expect(labels).toContain('Asaas: pagamento recebido')
    expect(labels).toContain('Asaas: assinatura atualizada')
    expect(labels).toContain('Asaas: pagamento atualizado')
    expect(labels).toContain('Asaas: PAYMENT_XYZ')
    expect(labels).not.toContain('Asaas: pagamento vencido')
  })

  test('suspensa que só tem assinatura cancelada não é "pagou, pode reativar"', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Cancelada', { status: 'SUSPENDED', sub: 'CANCELED', meses: [{ due: '2027-02-10', status: 'RECEIVED' }] })
    expect((await businessBilling(admin, l.id, NOW)).paidWhileSuspended).toBe(false)
    expect(await paidWhileSuspendedFor(admin, l.id, NOW)).toBe(false)
  })

  test('paidWhileSuspendedFor: suspensa com assinatura ativa e nada vencido; vencido, ativa ou sem assinatura não', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const paga = await loja('Paga', { status: 'SUSPENDED', meses: [{ due: '2027-02-10', status: 'RECEIVED' }] })
    const devendo = await loja('Devendo', { status: 'SUSPENDED', meses: [{ due: '2027-03-10' }] })
    const ativa = await loja('Ativa', { meses: [{ due: '2027-02-10', status: 'RECEIVED' }] })
    const sem = await loja('Sem', { status: 'SUSPENDED', sub: null })
    expect(await paidWhileSuspendedFor(admin, paga.id, NOW)).toBe(true)
    expect(await paidWhileSuspendedFor(admin, devendo.id, NOW)).toBe(false)
    expect(await paidWhileSuspendedFor(admin, ativa.id, NOW)).toBe(false)
    expect(await paidWhileSuspendedFor(admin, sem.id, NOW)).toBe(false)
    expect(await paidWhileSuspendedFor(admin, '00000000-0000-4000-8000-000000000000', NOW)).toBe(false)
    expect((await businessBilling(admin, paga.id, NOW)).paidWhileSuspended).toBe(true)
  })

  test('situação e "pagou suspensa" vêm do banco, mesmo com mais de 120 meses', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Histórica', { status: 'SUSPENDED', meses: [] })
    const sub = await prisma.billingSubscription.findFirstOrThrow({ where: { businessId: l.id } })
    const meses = Array.from({ length: 124 }, (_, i) => {
      const d = new Date(Date.UTC(2016, 11 + i, 10))
      const due = d.toISOString().slice(0, 10)
      return { businessId: l.id, subscriptionId: sub.id, asaasPaymentId: `hist_${i}`, dueDate: localToDbDate(due), originalDueDate: localToDbDate(due), valueCents: 1000, status: (i === 0 ? 'OVERDUE' : 'RECEIVED') as BillingPaymentStatus, billingType: 'PIX' as const }
    })
    await prisma.billingPayment.createMany({ data: meses })
    const b = await businessBilling(admin, l.id, NOW)
    expect(b.payments).toHaveLength(120)
    expect(b.situation.kind).toBe('overdue')
    expect(b.paidWhileSuspended).toBe(false)
  })

  test('loja arquivada ainda abre a aba; falha ao cancelar acende o alerta', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Velha', { status: 'ARCHIVED', sub: 'CANCEL_FAILED', meses: [{ due: '2027-02-03' }] })
    const b = await businessBilling(admin, l.id, NOW)
    expect(b.alertCancelFailed).toBe(true)
    expect(b.payments).toHaveLength(1)
    expect(b.situation.kind).toBe('overdue')
  })

  test('sem mensalidade e conta inexistente', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Nova', { sub: null })
    const b = await businessBilling(admin, l.id, NOW)
    expect(b).toMatchObject({ subscription: null, publicUrl: null, payments: [], settingsConnected: false, situation: { kind: 'none' }, document: null })
    expect((await domainError(businessBilling(admin, '00000000-0000-4000-8000-000000000000', NOW))).code).toBe('not_found')
    expect((await domainError(businessBilling(admin, 'x', NOW))).code).toBe('not_found')
  })
})

describe('billingOverview e billingAlert', () => {
  test('contadores do menu', async () => {
    await cena()
    await loja('Pagou Hoje', { meses: [{ due: '2027-03-15', status: 'RECEIVED', paidAt: new Date('2027-03-15T11:00:00Z') }] })
    const o = await billingOverview(admin, NOW)
    expect(o).toEqual({ paidToday: 1, overdueToday: 1 })
  })

  test('billingAlert só devolve INTERRUPTED e ERROR', async () => {
    expect(await billingAlert()).toBeNull()
    await prisma.billingSettings.create({ data: { id: 1, webhookStatus: 'ACTIVE' } })
    expect(await billingAlert()).toBeNull()
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'INTERRUPTED' } })
    expect(await billingAlert()).toBe('INTERRUPTED')
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'ERROR' } })
    expect(await billingAlert()).toBe('ERROR')
  })
})
