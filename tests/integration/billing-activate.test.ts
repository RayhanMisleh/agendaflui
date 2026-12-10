import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { processEvent, processPendingEvents, storeWebhookEvent } from '@/server/domain/platform/billing/events'
import {
  activateSubscription,
  cancelSubscription,
  cancelSubscriptionForArchive,
  changeSubscriptionValue,
  previewActivation,
  retryFailedCancellations,
} from '@/server/domain/platform/billing/subscriptions'
import { IntegrationError, setIntegrationsForTests, type AsaasGateway } from '@/server/integrations'
import { disconnectAsaas } from '@/server/domain/platform/billing/settings'
import { applySubscription } from '@/server/domain/platform/billing/sync'
import { dbDateToLocal } from '@/server/time'
import { resetDb } from '../setup/db'
import { CREDS, cenaCobranca, conectarAsaasFalso } from '../setup/billing'
import { domainError } from '../setup/expect'
import { makeBusiness, makeMembership, makePlan, makePlatformAdmin, makeUser } from '../setup/factories'
import type { FakeAsaas } from '@/server/integrations/fakes'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

const NOW = new Date('2026-12-07T15:00:00Z')
const CPF = '12345678909'
const CNPJ_ALFA = '12ABC34501DE35'

let admin: PlatformAdminActor
let adminId: string
let fake: FakeAsaas
/** O plano Pix de R$ 99,00 (padrão das entradas) e um de "Pix ou boleto". */
let planoPix: string
let planoBoleto: string

const entrada = (o: Partial<Parameters<typeof activateSubscription>[2]> = {}) => ({
  planId: planoPix,
  planVersion: 1,
  firstDueDate: '2026-12-10',
  businessVersion: 1,
  ...o,
})
/** Asaas que NÃO leva os meses em aberto junto com a assinatura apagada (a dúvida da spec, 11.3). */
function semCascata(f: FakeAsaas): void {
  f.deleteSubscription = async (_c, id) => {
    f.calls.push({ op: 'deleteSubscription', args: { id } })
    const sub = f.subscriptions.get(id)
    if (sub !== undefined) f.subscriptions.set(id, { ...sub, deleted: true, status: 'INACTIVE' })
  }
}
const chamadas = (op: string) => fake.calls.filter((c) => c.op === op)
const subs = (businessId: string) => prisma.billingSubscription.findMany({ where: { businessId } })

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  adminId = a.id
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
  planoPix = (await makePlan({ name: 'Pix' })).id
  planoBoleto = (await makePlan({ name: 'Boleto', method: 'PIX_BOLETO' })).id
})
afterEach(() => setIntegrationsForTests(null))

describe('ativar', () => {
  beforeEach(async () => {
    fake = await conectarAsaasFalso()
  })

  test('plano editado depois que a tela abriu: recusa com versão velha e não cria nada', async () => {
    const b = await makeBusiness({ document: CPF })
    await prisma.billingPlan.update({ where: { id: planoPix }, data: { cycle: 'YEARLY', version: { increment: 1 } } })
    const e = await domainError(activateSubscription(admin, b.id, entrada(), NOW))
    expect(e.reason).toBe('stale_version')
    expect(chamadas('createSubscription')).toHaveLength(0)
    expect(await prisma.billingSubscription.count()).toBe(0)
  })

  test('caminho feliz: customer com externalReference, assinatura ACTIVE, um mês e auditoria', async () => {
    const b = await makeBusiness({ document: CPF })
    const r = await activateSubscription(admin, b.id, entrada(), NOW)
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: r.subscriptionId } })
    expect(sub.status).toBe('ACTIVE')
    expect(sub.asaasSubscriptionId).toBe([...fake.subscriptions.keys()][0])
    expect(sub.createdById).toBe(adminId)
    expect(r.dueDateNotice).toBeNull()
    expect(chamadas('createCustomer')).toHaveLength(1)
    expect(chamadas('createCustomer')[0]?.args).toMatchObject({ externalReference: b.id, cpfCnpj: CPF, notificationDisabled: true })
    expect(chamadas('createSubscription')[0]?.args).toMatchObject({
      externalReference: sub.id,
      description: `Mensalidade AgendaFlui — ${b.name}`,
      billingType: 'PIX',
      valueCents: 9900,
    })
    const customer = await prisma.billingCustomer.findUniqueOrThrow({ where: { businessId: b.id } })
    expect(customer.document).toBe(CPF)
    expect(customer.publicToken).toMatch(/^[0-9a-f]{32}$/)
    const meses = await prisma.billingPayment.findMany({ where: { subscriptionId: sub.id } })
    expect(meses).toHaveLength(1)
    expect(dbDateToLocal(meses[0]!.dueDate)).toBe('2026-12-10')
    expect(meses[0]?.pixPayload).not.toBeNull()
    const log = await prisma.auditLog.findFirstOrThrow({ where: { businessId: b.id, action: 'billing.subscription_created' } })
    expect(log.metadata).toEqual({ planId: planoPix, valueCents: 9900, firstDueDate: '2026-12-10', method: 'PIX', cycle: 'MONTHLY' })
  })

  test('o plano vira a cópia da cobrança e o plano da conta; o ciclo anual e o cartão vão ao Asaas', async () => {
    const anual = await makePlan({ name: 'Anual', cycle: 'YEARLY', method: 'PIX_CARD', valueCents: 89000, commitmentMonths: 12 })
    const b = await makeBusiness({ document: CPF })
    const r = await activateSubscription(admin, b.id, entrada({ planId: anual.id }), NOW)
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: r.subscriptionId } })
    expect(sub).toMatchObject({ planId: anual.id, planName: 'Anual', cycle: 'YEARLY', commitmentMonths: 12, method: 'PIX_CARD', valueCents: 89000 })
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).billingPlanId).toBe(anual.id)
    expect(chamadas('createSubscription')[0]?.args).toMatchObject({ cycle: 'YEARLY', billingType: 'UNDEFINED', valueCents: 89000, description: `Anuidade AgendaFlui — ${b.name}` })
  })

  test('valor combinado vale no lugar do valor do plano', async () => {
    const b = await makeBusiness({ document: CPF })
    const r = await activateSubscription(admin, b.id, entrada({ valueCents: 7000 }), NOW)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: r.subscriptionId } })).valueCents).toBe(7000)
  })

  test('plano inativo, inexistente ou ausente é recusado e nada vai ao Asaas', async () => {
    const off = await makePlan({ name: 'Antigo', active: false })
    const b = await makeBusiness({ document: CPF })
    const e1 = await domainError(activateSubscription(admin, b.id, entrada({ planId: off.id }), NOW))
    expect(e1.fields?.planId).toBeDefined()
    const e2 = await domainError(activateSubscription(admin, b.id, entrada({ planId: '00000000-0000-4000-8000-000000000000' }), NOW))
    expect(e2.fields?.planId).toBeDefined()
    await domainError(activateSubscription(admin, b.id, entrada({ planId: undefined as unknown as string }), NOW))
    expect(chamadas('createSubscription')).toHaveLength(0)
    expect(await subs(b.id)).toHaveLength(0)
  })

  test('desconectar entre a leitura da chave e a reserva: a ativação é recusada e nada vai ao Asaas', async () => {
    const b = await makeBusiness({ document: CPF })
    const original = prisma.business.findUnique.bind(prisma.business) as (a: unknown) => Promise<unknown>
    const espiao = vi.spyOn(prisma.business, 'findUnique').mockImplementationOnce(((a: unknown) =>
      disconnectAsaas(admin, 1, NOW).then(() => original(a))) as never)
    const e = await domainError(activateSubscription(admin, b.id, entrada(), NOW))
    espiao.mockRestore()
    expect(e.reason).toBe('billing_not_connected')
    expect(await subs(b.id)).toHaveLength(0)
    expect(chamadas('createSubscription')).toHaveLength(0)
  })

  test('desconectar com uma reserva CREATING é recusado', async () => {
    const b = await makeBusiness({ document: CPF })
    await prisma.billingSubscription.create({ data: { businessId: b.id, status: 'CREATING', valueCents: 9900, firstDueDate: new Date('2026-12-10T00:00:00Z'), method: 'PIX', createdById: adminId } })
    expect((await domainError(disconnectAsaas(admin, 1, NOW))).reason).toBe('billing_env_locked')
  })

  test('boleto vai ao Asaas como BOLETO e o dono dá e-mail e telefone', async () => {
    const b = await makeBusiness({ document: CPF, email: 'loja@exemplo.test', phone: '+5511999998888' })
    const dono = await makeUser({ phone: '+5521988887777' })
    await makeMembership(b.id, dono.id, 'OWNER')
    await activateSubscription(admin, b.id, entrada({ planId: planoBoleto }), NOW)
    expect(chamadas('createSubscription')[0]?.args).toMatchObject({ billingType: 'BOLETO' })
    expect(chamadas('createCustomer')[0]?.args).toMatchObject({ email: dono.email, mobilePhone: '21988887777' })
  })

  test('sem dono, usa e-mail e telefone da loja; sem nenhum, vão nulos', async () => {
    const b = await makeBusiness({ document: CPF, email: 'loja@exemplo.test', phone: '+5511999998888' })
    await activateSubscription(admin, b.id, entrada(), NOW)
    expect(chamadas('createCustomer')[0]?.args).toMatchObject({ email: 'loja@exemplo.test', mobilePhone: '11999998888' })
    const c = await makeBusiness({ document: '52998224725' })
    await activateSubscription(admin, c.id, entrada(), NOW)
    expect(chamadas('createCustomer')[1]?.args).toMatchObject({ email: null, mobilePhone: null })
  })

  test('primeiro vencimento em sábado: aviso e mês no dia útil', async () => {
    const b = await makeBusiness({ document: CPF })
    const r = await activateSubscription(admin, b.id, entrada({ firstDueDate: '2027-01-09' }), NOW)
    expect(r.dueDateNotice).toBe('Vencimento ajustado para segunda, 11/01/2027 (dia útil).')
    const mes = await prisma.billingPayment.findFirstOrThrow({ where: { subscriptionId: r.subscriptionId } })
    expect(dbDateToLocal(mes.dueDate)).toBe('2027-01-11')
    expect(dbDateToLocal(mes.originalDueDate)).toBe('2027-01-09')
    expect(chamadas('updatePayment')).toHaveLength(1)
  })

  test('previewActivation é pura', () => {
    expect(previewActivation('2027-01-09')).toEqual({ dueDay: 9, notice: 'Vencimento ajustado para segunda, 11/01/2027 (dia útil).' })
    expect(previewActivation('2026-12-10')).toEqual({ dueDay: 10, notice: null })
  })

  test('dia 29 e data passada: erro no campo firstDueDate, sem chamada ao Asaas', async () => {
    const b = await makeBusiness({ document: CPF })
    expect((await domainError(activateSubscription(admin, b.id, entrada({ firstDueDate: '2026-12-29' }), NOW))).fields).toHaveProperty('firstDueDate')
    expect((await domainError(activateSubscription(admin, b.id, entrada({ firstDueDate: '2026-12-06' }), NOW))).fields).toHaveProperty('firstDueDate')
    expect((await domainError(activateSubscription(admin, b.id, entrada({ valueCents: 0 }), NOW))).fields).toHaveProperty('valueCents')
    expect(fake.calls).toHaveLength(0)
    expect(await subs(b.id)).toHaveLength(0)
  })

  test('sem documento na loja nem no formulário: erro no campo document', async () => {
    const b = await makeBusiness()
    expect((await domainError(activateSubscription(admin, b.id, entrada(), NOW))).fields).toHaveProperty('document')
    expect((await domainError(activateSubscription(admin, b.id, entrada({ document: '111.111.111-11' }), NOW))).fields).toHaveProperty('document')
    expect(fake.calls).toHaveLength(0)
  })

  test('documento do formulário é gravado na loja (versão sobe) e usado no customer', async () => {
    const b = await makeBusiness()
    await activateSubscription(admin, b.id, entrada({ document: '123.456.789-09', businessVersion: b.version }), NOW)
    const depois = await prisma.business.findUniqueOrThrow({ where: { id: b.id } })
    expect(depois.document).toBe(CPF)
    expect(depois.version).toBe(b.version + 1)
    expect(chamadas('createCustomer')[0]?.args).toMatchObject({ cpfCnpj: CPF })
  })

  test('versão da loja velha: stale_version e nada chega ao Asaas', async () => {
    const b = await makeBusiness()
    const e = await domainError(activateSubscription(admin, b.id, entrada({ document: CPF, businessVersion: b.version + 5 }), NOW))
    expect(e.reason).toBe('stale_version')
    expect(fake.calls).toHaveLength(0)
    expect(await subs(b.id)).toHaveLength(0)
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).document).toBeNull()
  })

  test('CNPJ alfanumérico: billing_document, da loja ou do formulário', async () => {
    const b = await makeBusiness()
    expect((await domainError(activateSubscription(admin, b.id, entrada({ document: CNPJ_ALFA, businessVersion: b.version }), NOW))).reason).toBe('billing_document')
    const c = await makeBusiness({ document: CNPJ_ALFA })
    expect((await domainError(activateSubscription(admin, c.id, entrada(), NOW))).reason).toBe('billing_document')
    expect((await domainError(activateSubscription(admin, c.id, entrada(), NOW))).fields?.document).toContain('Resumo')
    expect(fake.calls).toHaveLength(0)
  })

  test('integração desconectada, loja suspensa e loja inexistente', async () => {
    const b = await makeBusiness({ document: CPF, status: 'SUSPENDED' })
    expect((await domainError(activateSubscription(admin, b.id, entrada(), NOW))).reason).toBe('billing_invalid_state')
    expect((await domainError(activateSubscription(admin, '00000000-0000-4000-8000-000000000000', entrada(), NOW))).code).toBe('not_found')
    expect((await domainError(activateSubscription(admin, 'abc', entrada(), NOW))).code).toBe('not_found')
    const ok = await makeBusiness({ document: CPF })
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'DISCONNECTED' } })
    expect((await domainError(activateSubscription(admin, ok.id, entrada(), NOW))).reason).toBe('billing_not_connected')
  })

  test('admin desativado não ativa', async () => {
    const b = await makeBusiness({ document: CPF })
    await prisma.platformAdmin.update({ where: { id: adminId }, data: { active: false } })
    expect((await domainError(activateSubscription(admin, b.id, entrada(), NOW))).code).toBe('forbidden')
    expect(fake.calls).toHaveLength(0)
  })

  test('duas ativações juntas: uma ACTIVE, outra billing_already_active, um só POST', async () => {
    const b = await makeBusiness({ document: CPF })
    const r = await Promise.allSettled([activateSubscription(admin, b.id, entrada(), NOW), activateSubscription(admin, b.id, entrada(), NOW)])
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    const rejeitada = r.find((x) => x.status === 'rejected')
    expect(rejeitada?.status === 'rejected' && (rejeitada.reason as { reason?: string }).reason).toBe('billing_already_active')
    expect(chamadas('createSubscription')).toHaveLength(1)
    const linhas = await subs(b.id)
    expect(linhas).toHaveLength(1)
    expect(linhas[0]?.status).toBe('ACTIVE')
    expect(await prisma.billingPayment.count({ where: { businessId: b.id } })).toBe(1)
  })

  test('depois de ativa, nova ativação é recusada', async () => {
    const b = await makeBusiness({ document: CPF })
    await activateSubscription(admin, b.id, entrada(), NOW)
    expect((await domainError(activateSubscription(admin, b.id, entrada(), NOW))).reason).toBe('billing_already_active')
  })

  test('resposta do POST perdida: recupera pela referência e termina ACTIVE', async () => {
    const b = await makeBusiness({ document: CPF })
    fake.failNext('createSubscription', 'no_response')
    const r = await activateSubscription(admin, b.id, entrada(), NOW)
    expect(chamadas('createSubscription')).toHaveLength(1)
    expect(chamadas('findSubscriptionByReference')).toHaveLength(1)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: r.subscriptionId } })).status).toBe('ACTIVE')
    expect(fake.subscriptions.size).toBe(1)
  })

  test('POST sem resposta e assinatura não encontrada: a reserva fica CREATING e nova ativação é recusada', async () => {
    const b = await makeBusiness({ document: CPF })
    fake.failNext('createSubscription', new IntegrationError('timeout', 'sem resposta'))
    const e = await domainError(activateSubscription(admin, b.id, entrada(), NOW))
    expect(e.reason).toBe('billing_gateway')
    expect(e.message).toContain('não confirmou')
    expect((await subs(b.id)).map((x) => x.status)).toEqual(['CREATING'])
    expect((await domainError(activateSubscription(admin, b.id, entrada(), NOW))).reason).toBe('billing_already_active')
    expect(chamadas('createSubscription')).toHaveLength(1)
  })

  test('POST sem resposta e a busca também falha: a reserva fica CREATING', async () => {
    const b = await makeBusiness({ document: CPF })
    fake.failNext('createSubscription', new IntegrationError('unavailable', 'fora do ar'))
    fake.failNext('findSubscriptionByReference', new IntegrationError('unavailable', 'fora do ar'))
    const e = await domainError(activateSubscription(admin, b.id, entrada(), NOW))
    expect(e.reason).toBe('billing_gateway')
    expect((await subs(b.id)).map((x) => x.status)).toEqual(['CREATING'])
    expect((await domainError(activateSubscription(admin, b.id, entrada(), NOW))).reason).toBe('billing_already_active')
    expect(chamadas('createSubscription')).toHaveLength(1)
  })

  test('CANCEL_FAILED bloqueia nova ativação da loja', async () => {
    const b = await makeBusiness({ document: CPF })
    await prisma.billingSubscription.create({
      data: { businessId: b.id, status: 'CANCEL_FAILED', asaasSubscriptionId: 'sub_x', valueCents: 9900, firstDueDate: new Date('2026-12-10T00:00:00Z'), method: 'PIX', createdById: adminId },
    })
    const e = await domainError(activateSubscription(admin, b.id, entrada(), NOW))
    expect(e.reason).toBe('billing_already_active')
    expect(e.message).toContain('cancelamento')
    expect(chamadas('createSubscription')).toHaveLength(0)
  })

  test('loja suspensa entre a leitura e a reserva: recusada sem chamar o Asaas', async () => {
    const b = await makeBusiness({ document: CPF })
    // A leitura do formulário já passou; o admin que suspende vence a corrida pela trava.
    const real = prisma.business.findUnique.bind(prisma.business) as unknown as (a: unknown) => Promise<unknown>
    const spy = vi.spyOn(prisma.business, 'findUnique').mockImplementationOnce((async (args: unknown) => {
      const x = await real(args)
      await prisma.business.update({ where: { id: b.id }, data: { status: 'SUSPENDED' } })
      return x
    }) as unknown as typeof prisma.business.findUnique)
    const e = await domainError(activateSubscription(admin, b.id, entrada(), NOW))
    spy.mockRestore()
    expect(e.reason).toBe('billing_invalid_state')
    expect(fake.calls).toHaveLength(0)
    expect(await subs(b.id)).toHaveLength(0)
  })

  test('Asaas recusa o documento: reserva apagada e erro no campo', async () => {
    const b = await makeBusiness({ document: CPF })
    fake.failNext('createSubscription', new IntegrationError('rejected', 'O Asaas recusou o CPF/CNPJ informado.', 'document'))
    const e = await domainError(activateSubscription(admin, b.id, entrada(), NOW))
    expect(e.fields).toHaveProperty('document')
    expect(await subs(b.id)).toHaveLength(0)
    expect(chamadas('deleteSubscription')).toHaveLength(0)
  })

  test('customer que o Asaas já tem para a loja é reaproveitado', async () => {
    const b = await makeBusiness({ document: CPF })
    const existente = await fake.createCustomer({ apiKey: 'x', environment: 'SANDBOX' }, { name: 'x', cpfCnpj: CPF, email: null, mobilePhone: null, externalReference: b.id, notificationDisabled: true })
    await activateSubscription(admin, b.id, entrada(), NOW)
    expect(chamadas('createCustomer')).toHaveLength(1)
    expect((await prisma.billingCustomer.findUniqueOrThrow({ where: { businessId: b.id } })).asaasCustomerId).toBe(existente.id)
  })

  test('customer já gravado é usado sem consultar o Asaas', async () => {
    const b = await makeBusiness({ document: CPF })
    await activateSubscription(admin, b.id, entrada(), NOW)
    const sub = await prisma.billingSubscription.findFirstOrThrow({ where: { businessId: b.id } })
    await cancelSubscription(admin, sub.id, { version: sub.version }, NOW)
    await activateSubscription(admin, b.id, entrada(), NOW)
    expect(chamadas('createCustomer')).toHaveLength(1)
    expect(chamadas('findCustomerByReference')).toHaveLength(1)
    expect(chamadas('createSubscription')).toHaveLength(2)
  })

  describe('falha ao gravar depois do POST', () => {
    /** Desativa o admin logo depois de o Asaas criar a assinatura: a gravação final recusa e a ativação precisa compensar. */
    function falharDepoisDoPost(): void {
      const original = fake.createSubscription.bind(fake)
      const gateway: AsaasGateway = {
        ...fake,
        createSubscription: async (c, i) => {
          const r = await original(c, i)
          await prisma.platformAdmin.update({ where: { id: adminId }, data: { active: false } })
          return r
        },
      }
      setIntegrationsForTests({ asaas: gateway })
    }

    test('compensa com DELETE e não deixa linha local', async () => {
      const b = await makeBusiness({ document: CPF })
      falharDepoisDoPost()
      await domainError(activateSubscription(admin, b.id, entrada(), NOW))
      expect(chamadas('deleteSubscription')).toHaveLength(1)
      expect(await subs(b.id)).toHaveLength(0)
    })

    test('compensa também o primeiro mês que o Asaas gerou, se não for levado junto com a assinatura', async () => {
      const b = await makeBusiness({ document: CPF })
      semCascata(fake)
      falharDepoisDoPost()
      await domainError(activateSubscription(admin, b.id, entrada(), NOW))
      expect(chamadas('deletePayment')).toHaveLength(1)
      expect([...fake.payments.values()].every((p) => p.deleted)).toBe(true)
    })

    test('o mês que não pôde ser apagado deixa a linha CANCEL_FAILED, e a conciliação o apaga', async () => {
      const b = await makeBusiness({ document: CPF })
      semCascata(fake)
      falharDepoisDoPost()
      fake.failNext('deletePayment', new IntegrationError('unavailable', 'fora do ar'))
      await domainError(activateSubscription(admin, b.id, entrada(), NOW))
      const [linha] = await subs(b.id)
      expect(linha?.status).toBe('CANCEL_FAILED')
      expect([...fake.payments.values()].some((p) => !p.deleted)).toBe(true)
      expect(await retryFailedCancellations(NOW)).toBe(1)
      expect([...fake.payments.values()].every((p) => p.deleted)).toBe(true)
    })

    test('se o DELETE também falha, a linha fica CANCEL_FAILED com o id do Asaas e a conciliação a encerra', async () => {
      const b = await makeBusiness({ document: CPF })
      falharDepoisDoPost()
      fake.failNext('deleteSubscription', new IntegrationError('unavailable', 'fora do ar'))
      await domainError(activateSubscription(admin, b.id, entrada(), NOW))
      const [linha] = await subs(b.id)
      expect(linha?.status).toBe('CANCEL_FAILED')
      expect(linha?.asaasSubscriptionId).toBe([...fake.subscriptions.keys()][0])
      expect(await retryFailedCancellations(NOW)).toBe(1)
      expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: linha!.id } })).status).toBe('CANCELED')
      expect([...fake.subscriptions.values()][0]?.deleted).toBe(true)
    })
  })

  test('webhook do primeiro mês antes de gravar o id: fica pendente e entra depois da ativação', async () => {
    const b = await makeBusiness({ document: CPF })
    let eventId = ''
    let early: string | undefined
    const original = fake.createSubscription.bind(fake)
    setIntegrationsForTests({
      asaas: {
        ...fake,
        createSubscription: async (c, i) => {
          const sub = await original(c, i)
          const pay = [...fake.payments.values()].find((p) => p.subscriptionId === sub.id)
          const stored = await storeWebhookEvent({ id: 'evt_early', event: 'PAYMENT_CREATED', payment: { id: pay?.id } }, NOW)
          eventId = stored?.id ?? ''
          early = await processEvent(eventId, () => NOW)
          return sub
        },
      },
    })
    const r = await activateSubscription(admin, b.id, entrada(), NOW)
    expect(early).toBe('pending')
    expect((await prisma.billingEvent.findUniqueOrThrow({ where: { id: eventId } })).processedAt).toBeNull()
    expect(await prisma.billingPayment.count({ where: { subscriptionId: r.subscriptionId } })).toBe(1)
    const depois = new Date(NOW.getTime() + 10 * 60_000)
    expect(await processPendingEvents(() => depois)).toEqual({ reprocessados: 1, pendentes: 0 })
    expect((await prisma.billingEvent.findUniqueOrThrow({ where: { id: eventId } })).processedAt).not.toBeNull()
    expect(await prisma.billingPayment.count({ where: { subscriptionId: r.subscriptionId } })).toBe(1)
  })
})

describe('alterar valor', () => {
  test('applyToOpen: o Asaas recebe updatePendingPayments e os meses em aberto refletem o valor', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    await changeSubscriptionValue(admin, sub.id, { valueCents: 12900, applyToOpen: true, version: sub.version }, NOW)
    expect(c.fake.calls.find((x) => x.op === 'updateSubscription')?.args).toMatchObject({ valueCents: 12900, updatePendingPayments: true })
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).valueCents).toBe(12900)
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })).valueCents).toBe(12900)
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'billing.subscription_value_changed' } })
    expect(log.metadata).toEqual({ fromValueCents: 9900, toValueCents: 12900, applyToOpen: true })
  })

  test('sem applyToOpen os meses em aberto ficam como estão', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    await changeSubscriptionValue(admin, sub.id, { valueCents: 12900, applyToOpen: false, version: sub.version }, NOW)
    expect(c.fake.calls.find((x) => x.op === 'updateSubscription')?.args).toMatchObject({ updatePendingPayments: false })
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })).valueCents).toBe(9900)
  })

  test('versão velha: stale_version sem chamada ao Asaas; assinatura cancelada: billing_invalid_state', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    const antes = c.fake.calls.length
    expect((await domainError(changeSubscriptionValue(admin, sub.id, { valueCents: 1000, applyToOpen: false, version: sub.version + 1 }, NOW))).reason).toBe('stale_version')
    expect(c.fake.calls).toHaveLength(antes)
    await prisma.billingSubscription.update({ where: { id: sub.id }, data: { status: 'CANCELED' } })
    expect((await domainError(changeSubscriptionValue(admin, sub.id, { valueCents: 1000, applyToOpen: false, version: sub.version }, NOW))).reason).toBe('billing_invalid_state')
  })

  test('segunda alteração com a versão antiga: stale_version, sem PUT no Asaas', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    await changeSubscriptionValue(admin, sub.id, { valueCents: 12900, applyToOpen: false, version: sub.version }, NOW)
    expect((await domainError(changeSubscriptionValue(admin, sub.id, { valueCents: 15000, applyToOpen: false, version: sub.version }, NOW))).reason).toBe('stale_version')
    expect(c.fake.calls.filter((x) => x.op === 'updateSubscription')).toHaveLength(1)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).valueCents).toBe(12900)
  })

  test('falha ao processar os eventos sintéticos não vira erro para o admin', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    c.fake.failNext('getSubscription', new IntegrationError('unavailable', 'fora do ar'))
    await changeSubscriptionValue(admin, sub.id, { valueCents: 12900, applyToOpen: false, version: sub.version }, NOW)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).valueCents).toBe(12900)
  })

  test('Asaas recusa o valor: erro no campo e nada muda', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    c.fake.failNext('updateSubscription', new IntegrationError('rejected', 'O Asaas recusou o valor informado.', 'value'))
    const e = await domainError(changeSubscriptionValue(admin, sub.id, { valueCents: 12900, applyToOpen: true, version: sub.version }, NOW))
    expect(e.fields).toHaveProperty('valueCents')
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).valueCents).toBe(9900)
  })
})

describe('cancelar', () => {
  test('exclui a assinatura e os meses em aberto; CANCELED', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    expect(await cancelSubscription(admin, sub.id, { version: sub.version }, NOW)).toEqual({ status: 'CANCELED' })
    expect(c.fake.calls.filter((x) => x.op === 'deleteSubscription')).toHaveLength(1)
    expect(c.fake.calls.filter((x) => x.op === 'deletePayment').map((x) => x.args)).toEqual([{ id: c.asaasPaymentId }])
    const depois = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })
    expect(depois.status).toBe('CANCELED')
    expect(depois.canceledAt).toEqual(NOW)
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })).status).toBe('CANCELED')
    expect(await prisma.auditLog.count({ where: { action: 'billing.subscription_canceled' } })).toBe(1)
  })

  test('mês já recebido não é excluído nem alterado', async () => {
    const c = await cenaCobranca()
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status: 'RECEIVED' } })
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    await cancelSubscription(admin, sub.id, { version: sub.version }, NOW)
    expect(c.fake.calls.filter((x) => x.op === 'deletePayment')).toHaveLength(0)
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })).status).toBe('RECEIVED')
  })

  test('mês já excluído no Asaas não quebra', async () => {
    const c = await cenaCobranca()
    c.fake.setPayment(c.asaasPaymentId, { deleted: true })
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    expect((await cancelSubscription(admin, sub.id, { version: sub.version }, NOW)).status).toBe('CANCELED')
  })

  test('Asaas não confirma: CANCEL_FAILED e a conciliação conclui depois', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    c.fake.failNext('deleteSubscription', new IntegrationError('unavailable', 'fora do ar'))
    expect(await cancelSubscription(admin, sub.id, { version: sub.version }, NOW)).toEqual({ status: 'CANCEL_FAILED' })
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('CANCEL_FAILED')
    expect(await prisma.auditLog.count({ where: { action: 'billing.subscription_cancel_failed' } })).toBe(1)
    expect(await retryFailedCancellations(NOW)).toBe(1)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('CANCELED')
    expect(await retryFailedCancellations(NOW)).toBe(0)
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'billing.subscription_canceled' } })
    expect(log.actorType).toBe('SYSTEM')
  })

  test('o webhook SUBSCRIPTION_DELETED chega antes da gravação: a linha já CANCELED ainda cancela os meses e grava a auditoria', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    const orig = c.fake.deletePayment.bind(c.fake)
    c.fake.deletePayment = async (...a) => {
      await applySubscription(c.asaasSubscriptionId, { creds: CREDS, eventType: 'SUBSCRIPTION_DELETED' })
      return orig(...a)
    }
    await expect(cancelSubscription(admin, sub.id, { version: sub.version }, NOW)).resolves.toEqual({ status: 'CANCELED' })
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('CANCELED')
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })).status).toBe('CANCELED')
    expect(await prisma.auditLog.count({ where: { action: 'billing.subscription_canceled' } })).toBe(1)
  })

  test('o webhook chega antes e um mês falha: vira CANCEL_FAILED (com auditoria) e a conciliação termina', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    const orig = c.fake.deletePayment.bind(c.fake)
    c.fake.deletePayment = async () => {
      await applySubscription(c.asaasSubscriptionId, { creds: CREDS, eventType: 'SUBSCRIPTION_DELETED' })
      throw new IntegrationError('unavailable', 'fora do ar')
    }
    await expect(cancelSubscription(admin, sub.id, { version: sub.version }, NOW)).resolves.toEqual({ status: 'CANCEL_FAILED' })
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('CANCEL_FAILED')
    expect(await prisma.auditLog.count({ where: { action: 'billing.subscription_cancel_failed' } })).toBe(1)
    c.fake.deletePayment = orig
    expect(await retryFailedCancellations(NOW)).toBe(1)
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })).status).toBe('CANCELED')
  })

  test('o webhook chega depois de um mês falhar: CANCEL_FAILED continua e a conciliação o encerra', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    c.fake.failNext('deletePayment', new IntegrationError('unavailable', 'fora do ar'))
    expect(await cancelSubscription(admin, sub.id, { version: sub.version }, NOW)).toEqual({ status: 'CANCEL_FAILED' })
    await applySubscription(c.asaasSubscriptionId, { creds: CREDS, eventType: 'SUBSCRIPTION_DELETED' })
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('CANCEL_FAILED')
    expect(await retryFailedCancellations(NOW)).toBe(1)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('CANCELED')
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })).status).toBe('CANCELED')
  })

  test('admin desativado entre o Asaas e a gravação: o cancelamento volta sem erro', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    const orig = c.fake.deleteSubscription.bind(c.fake)
    c.fake.deleteSubscription = async (...a) => {
      await prisma.platformAdmin.update({ where: { id: adminId }, data: { active: false } })
      return orig(...a)
    }
    await expect(cancelSubscription(admin, sub.id, { version: sub.version }, NOW)).resolves.toEqual({ status: 'CANCELED' })
    expect(c.fake.calls.filter((x) => x.op === 'deleteSubscription')).toHaveLength(1)
  })

  test('mudar o valor: versão que andou durante o PUT não vira erro depois do Asaas', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    const orig = c.fake.updateSubscription.bind(c.fake)
    c.fake.updateSubscription = async (...a) => {
      await prisma.billingSubscription.update({ where: { id: sub.id }, data: { version: { increment: 1 } } })
      return orig(...a)
    }
    await expect(changeSubscriptionValue(admin, sub.id, { valueCents: 12900, applyToOpen: false, version: sub.version }, NOW)).resolves.toBeUndefined()
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).valueCents).toBe(12900)
  })

  test('mudar o valor: admin desativado entre o Asaas e a gravação não vira erro', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    const orig = c.fake.updateSubscription.bind(c.fake)
    c.fake.updateSubscription = async (...a) => {
      await prisma.platformAdmin.update({ where: { id: adminId }, data: { active: false } })
      return orig(...a)
    }
    await expect(changeSubscriptionValue(admin, sub.id, { valueCents: 12900, applyToOpen: false, version: sub.version }, NOW)).resolves.toBeUndefined()
  })

  test('cancelamento de arquivar: o DELETE da assinatura falha, a linha continua ACTIVE e a conciliação não a toca', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    c.fake.failNext('deleteSubscription', new IntegrationError('unavailable', 'fora do ar'))
    expect(await cancelSubscriptionForArchive(admin, sub.id, { version: sub.version }, NOW)).toEqual({ status: 'UNCHANGED' })
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('ACTIVE')
    const antes = c.fake.calls.length
    expect(await retryFailedCancellations(NOW)).toBe(0)
    expect(c.fake.calls).toHaveLength(antes)
  })

  test('cancelamento de arquivar: assinatura apagada e mês que falha vira CANCEL_FAILED', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    c.fake.failNext('deletePayment', new IntegrationError('unavailable', 'fora do ar'))
    expect(await cancelSubscriptionForArchive(admin, sub.id, { version: sub.version }, NOW)).toEqual({ status: 'CANCEL_FAILED' })
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('CANCEL_FAILED')
  })

  test('a conciliação segue adiante quando uma linha falha', async () => {
    const c = await cenaCobranca()
    const outra = await makeBusiness()
    const a = await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { status: 'CANCEL_FAILED' } })
    const b = await prisma.billingSubscription.create({
      data: { businessId: outra.id, status: 'CANCEL_FAILED', asaasSubscriptionId: 'sub_outra', valueCents: 9900, firstDueDate: new Date('2026-12-10T00:00:00Z'), method: 'PIX', createdById: adminId },
    })
    // Falha inesperada (não do Asaas) na primeira linha: a segunda ainda é tentada.
    const orig = c.fake.deleteSubscription.bind(c.fake)
    let primeira = true
    c.fake.deleteSubscription = async (...args) => {
      if (primeira) {
        primeira = false
        throw new Error('boom')
      }
      return orig(...args)
    }
    c.fake.subscriptions.set('sub_outra', { id: 'sub_outra', customerId: 'x', status: 'ACTIVE', deleted: false, valueCents: 9900, nextDueDate: '2026-12-10', billingType: 'PIX', externalReference: b.id })
    expect(await retryFailedCancellations(NOW)).toBe(1)
    const estados = await prisma.billingSubscription.findMany({ where: { id: { in: [a.id, b.id] } }, orderBy: { createdAt: 'asc' } })
    expect(estados.map((x) => x.status).sort()).toEqual(['CANCELED', 'CANCEL_FAILED'])
  })

  test('versão velha e assinatura já cancelada são recusadas', async () => {
    const c = await cenaCobranca()
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    expect((await domainError(cancelSubscription(admin, sub.id, { version: sub.version + 1 }, NOW))).reason).toBe('stale_version')
    await cancelSubscription(admin, sub.id, { version: sub.version }, NOW)
    const e = await domainError(cancelSubscription(admin, sub.id, { version: sub.version + 1 }, NOW))
    expect(e.reason).toBe('billing_invalid_state')
  })
})
