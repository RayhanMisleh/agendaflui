import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { prisma } from '@/server/db/client'
import { storeWebhookEvent } from '@/server/domain/platform/billing/events'
import { billingDaily, billingRound, newBillingRoundState } from '@/server/domain/platform/billing/scheduler'
import { IntegrationError, setIntegrationsForTests } from '@/server/integrations'
import { fakeAsaas } from '@/server/integrations/fakes'
import { resetDb } from '../setup/db'
import { CREDS, cenaCobranca, type CenaCobranca } from '../setup/billing'

/** 04:31 em São Paulo (UTC-3). */
const OK = new Date('2026-12-07T07:31:00Z')
/** 03:00 em São Paulo. */
const CEDO = new Date('2026-12-07T06:00:00Z')
const min = (d: Date, m: number): Date => new Date(d.getTime() + m * 60_000)

function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error('valor ausente')
  return v
}

let c: CenaCobranca

beforeEach(async () => {
  await resetDb()
  c = await cenaCobranca()
})
afterEach(() => setIntegrationsForTests(null))

const linhasDiarias = () => prisma.schedulerRun.findMany({ where: { kind: 'billing_daily' } })
const pagamento = () => prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })
const chamadas = (op: string) => c.fake.calls.filter((x) => x.op === op).length

describe('billingDaily: portão', () => {
  test('antes das 04:30 não roda; depois roda e grava uma linha; a segunda chamada do dia devolve null', async () => {
    expect(await billingDaily(CEDO)).toBeNull()
    expect(await linhasDiarias()).toHaveLength(0)
    const r = await billingDaily(OK)
    expect(r).toMatchObject({ conferidos: 1 })
    const linhas = await linhasDiarias()
    expect(linhas).toHaveLength(1)
    expect(linhas[0]).toMatchObject({ ok: true })
    expect(linhas[0]?.finishedAt).not.toBeNull()
    expect(linhas[0]?.summary).toContain('conferidos 1')
    expect(await billingDaily(min(OK, 60))).toBeNull()
    expect(await linhasDiarias()).toHaveLength(1)
  })

  test('no dia seguinte roda de novo', async () => {
    expect(await billingDaily(OK)).not.toBeNull()
    expect(await billingDaily(min(OK, 24 * 60))).not.toBeNull()
    expect(await linhasDiarias()).toHaveLength(2)
  })

  test('linha do dia com falha não bloqueia: a próxima chamada roda', async () => {
    await prisma.schedulerRun.create({ data: { kind: 'billing_daily', startedAt: min(OK, -30), finishedAt: min(OK, -29), ok: false, summary: 'erro' } })
    expect(await billingDaily(OK)).not.toBeNull()
    expect(await linhasDiarias()).toHaveLength(2)
  })

  test('execução em andamento há 30 min bloqueia; há 3 h (interrompida) não', async () => {
    const linha = await prisma.schedulerRun.create({ data: { kind: 'billing_daily', startedAt: min(OK, -30), ok: true, summary: '' } })
    expect(await billingDaily(OK)).toBeNull()
    await prisma.schedulerRun.update({ where: { id: linha.id }, data: { startedAt: min(OK, -180) } })
    expect(await billingDaily(OK)).not.toBeNull()
  })

  test('duas chamadas ao mesmo tempo: só uma devolve resultado', async () => {
    const r = await Promise.all([billingDaily(OK), billingDaily(OK)])
    expect(r.filter((x) => x !== null)).toHaveLength(1)
    expect(await linhasDiarias()).toHaveLength(1)
  })

  test('sem integração conectada: zeros, linha gravada e nenhuma chamada ao Asaas', async () => {
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'DISCONNECTED', apiKeyEnc: null } })
    const r = await billingDaily(OK)
    expect(r).toEqual({ conferidos: 0, importados: 0, ajustados: 0, pendentes: 0, reprocessados: 0, reservas: 0, cancelamentos: 0 })
    expect(await linhasDiarias()).toHaveLength(1)
    expect(c.fake.calls.filter((x) => x.op !== 'createCustomer' && x.op !== 'createSubscription')).toHaveLength(0)
  })
})

describe('billingDaily: conciliação', () => {
  test('mês que existe no Asaas e não localmente é importado', async () => {
    c.fake.addSubscriptionPayment(c.asaasSubscriptionId, '2027-01-11')
    const r = await billingDaily(OK)
    expect(r?.importados).toBe(1)
    expect(await prisma.billingPayment.count({ where: { subscriptionId: c.subscriptionId } })).toBe(2)
  })

  test('mês local PENDING que o Asaas tem como RECEIVED é atualizado', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED', paidDate: '2026-12-07', netValueCents: 9800 })
    const r = await billingDaily(OK)
    expect(r?.ajustados).toBeGreaterThanOrEqual(1)
    expect((await pagamento()).status).toBe('RECEIVED')
  })

  test('valor mudado direto no Asaas: a assinatura local acompanha', async () => {
    c.fake.subscriptions.set(c.asaasSubscriptionId, { ...must(c.fake.subscriptions.get(c.asaasSubscriptionId)), valueCents: 12000 })
    await billingDaily(OK)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })).valueCents).toBe(12000)
  })

  test('vencimento em dia não útil no Asaas volta a ser ajustado', async () => {
    c.fake.setPayment(c.asaasPaymentId, { dueDate: '2026-12-12' })
    await billingDaily(OK)
    expect(c.fake.payments.get(c.asaasPaymentId)?.dueDate).toBe('2026-12-14')
    expect((await pagamento()).dueDate.toISOString().slice(0, 10)).toBe('2026-12-14')
  })

  test('o mesmo mês ajustado e divergente conta uma vez em ajustados', async () => {
    c.fake.setPayment(c.asaasPaymentId, { dueDate: '2026-12-12' })
    const r = await billingDaily(OK)
    expect(r?.ajustados).toBe(1)
  })

  test('CANCEL_FAILED com o Asaas ok vira CANCELED', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { status: 'CANCEL_FAILED' } })
    const r = await billingDaily(OK)
    expect(r?.cancelamentos).toBe(1)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })).status).toBe('CANCELED')
  })

  test('loja arquivada fica fora da conferência dos meses', async () => {
    await prisma.business.update({ where: { id: c.business.id }, data: { status: 'ARCHIVED' } })
    const r = await billingDaily(OK)
    expect(r?.conferidos).toBe(0)
    expect(chamadas('getPayment')).toBe(0)
  })

  test('mais de 300 meses em aberto: confere 300 e o resumo diz quantos ficaram', async () => {
    const base = await pagamento()
    await prisma.billingPayment.createMany({
      data: Array.from({ length: 301 }, (_, i) => ({
        businessId: base.businessId,
        subscriptionId: base.subscriptionId,
        asaasPaymentId: `pay_extra_${i}`,
        dueDate: new Date(Date.UTC(2020, 0, 1 + i)),
        originalDueDate: new Date(Date.UTC(2020, 0, 1 + i)),
        valueCents: 9900,
        status: 'PENDING' as const,
        billingType: 'PIX' as const,
      })),
    })
    for (let i = 0; i < 301; i++) c.fake.payments.set(`pay_extra_${i}`, { ...must(c.fake.payments.get(c.asaasPaymentId)), id: `pay_extra_${i}`, dueDate: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), status: 'OVERDUE' })
    const r = await billingDaily(OK)
    expect(r?.conferidos).toBe(300)
    expect(r?.pendentes).toBe(2)
  })
})

describe('billingDaily: reservas esquecidas', () => {
  async function comReserva(idadeMin: number): Promise<CenaCobranca> {
    await resetDb()
    const cena = await cenaCobranca({ subscriptionStatus: 'CREATING' })
    await prisma.billingSubscription.update({ where: { id: cena.subscriptionId }, data: { createdAt: min(OK, -idadeMin) } })
    c = cena
    return cena
  }

  test('CREATING com 20 min que o Asaas já tem vira ACTIVE e importa o mês', async () => {
    const cena = await comReserva(20)
    const r = await billingDaily(OK)
    expect(r?.reservas).toBe(1)
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: cena.subscriptionId } })
    expect(sub).toMatchObject({ status: 'ACTIVE', asaasSubscriptionId: cena.asaasSubscriptionId })
    expect(await prisma.billingPayment.count({ where: { subscriptionId: cena.subscriptionId } })).toBe(1)
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'billing.subscription_created', targetId: cena.subscriptionId } })
    expect(audit).toMatchObject({ actorType: 'SYSTEM', actorId: null })
  })

  test('CREATING com 20 min que o Asaas não tem: a reserva some', async () => {
    const cena = await comReserva(20)
    cena.fake.subscriptions.clear()
    const r = await billingDaily(OK)
    expect(r?.reservas).toBe(1)
    expect(await prisma.billingSubscription.count({ where: { id: cena.subscriptionId } })).toBe(0)
  })

  test('CREATING com 5 min não é tocada nem consultada', async () => {
    const cena = await comReserva(5)
    const r = await billingDaily(OK)
    expect(r?.reservas).toBe(0)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: cena.subscriptionId } })).status).toBe('CREATING')
    expect(chamadas('findSubscriptionByReference')).toBe(0)
  })

  test('loja arquivada depois da reserva: a assinatura achada no Asaas é apagada e a reserva some', async () => {
    const cena = await comReserva(20)
    await prisma.business.update({ where: { id: cena.business.id }, data: { status: 'ARCHIVED' } })
    const r = await billingDaily(OK)
    expect(r?.reservas).toBe(1)
    expect(chamadas('deleteSubscription')).toBe(1)
    expect(cena.fake.subscriptions.get(cena.asaasSubscriptionId)?.deleted).toBe(true)
    expect(await prisma.billingSubscription.count({ where: { businessId: cena.business.id } })).toBe(0)
  })

  test('loja arquivada depois da reserva: o primeiro mês que o Asaas não levou junto também é apagado', async () => {
    const cena = await comReserva(20)
    cena.fake.deleteSubscription = async (_c, id) => {
      cena.fake.calls.push({ op: 'deleteSubscription', args: { id } })
      const sub = cena.fake.subscriptions.get(id)
      if (sub !== undefined) cena.fake.subscriptions.set(id, { ...sub, deleted: true, status: 'INACTIVE' })
    }
    await prisma.business.update({ where: { id: cena.business.id }, data: { status: 'ARCHIVED' } })
    await billingDaily(OK)
    expect(chamadas('deletePayment')).toBe(1)
    expect([...cena.fake.payments.values()].every((p) => p.deleted)).toBe(true)
    expect(await prisma.billingSubscription.count({ where: { businessId: cena.business.id } })).toBe(0)
  })

  test('loja arquivada e o DELETE falha: CANCEL_FAILED com o id do Asaas', async () => {
    const cena = await comReserva(20)
    await prisma.business.update({ where: { id: cena.business.id }, data: { status: 'ARCHIVED' } })
    // A segunda falha é a nova tentativa da própria rotina (cancelamentos), no fim do mesmo dia.
    cena.fake.failNext('deleteSubscription', new IntegrationError('unavailable', 'fora do ar'))
    cena.fake.failNext('deleteSubscription', new IntegrationError('unavailable', 'fora do ar'))
    const r = await billingDaily(OK)
    expect(r?.cancelamentos).toBe(0)
    expect(await prisma.billingSubscription.findUniqueOrThrow({ where: { id: cena.subscriptionId } })).toMatchObject({ status: 'CANCEL_FAILED', asaasSubscriptionId: cena.asaasSubscriptionId })
    // No dia seguinte a rotina termina o cancelamento.
    expect((await billingDaily(min(OK, 24 * 60)))?.cancelamentos).toBe(1)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: cena.subscriptionId } })).status).toBe('CANCELED')
  })

  test('loja suspensa depois da reserva: vira ACTIVE como sempre', async () => {
    const cena = await comReserva(20)
    await prisma.business.update({ where: { id: cena.business.id }, data: { status: 'SUSPENDED' } })
    await billingDaily(OK)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: cena.subscriptionId } })).status).toBe('ACTIVE')
  })

  test('erro na consulta: a reserva fica para o dia seguinte', async () => {
    const cena = await comReserva(20)
    cena.fake.failNext('findSubscriptionByReference', new IntegrationError('unavailable', 'fora do ar'))
    const r = await billingDaily(OK)
    expect(r?.reservas).toBe(0)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: cena.subscriptionId } })).status).toBe('CREATING')
  })
})

describe('billingRound', () => {
  async function ligarWebhook(): Promise<string> {
    const w = await c.fake.createWebhook(CREDS, { url: 'https://x.test/h', email: 'a@b.test', authToken: 't', events: [] })
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookId: w.id } })
    return w.id
  }
  const settings = () => prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })

  test('webhook interrompido é reativado e fica INTERRUPTED; na verificação seguinte volta a ACTIVE', async () => {
    const id = await ligarWebhook()
    c.fake.webhooks.set(id, { ...must(c.fake.webhooks.get(id)), interrupted: true })
    const state = newBillingRoundState()
    const r = await billingRound(OK, state)
    expect(r.webhook).toBe(1)
    expect(chamadas('reactivateWebhook')).toBe(1)
    expect((await settings()).webhookStatus).toBe('INTERRUPTED')
    // Antes de 30 min o portão não abre.
    await billingRound(min(OK, 10), state)
    expect(chamadas('getWebhook')).toBe(1)
    const r2 = await billingRound(min(OK, 31), state)
    expect(r2.webhook).toBe(1)
    expect((await settings()).webhookStatus).toBe('ACTIVE')
  })

  test('webhook que o Asaas não tem mais: ERROR com webhook_missing', async () => {
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookId: 'hook_inexistente' } })
    const r = await billingRound(OK, newBillingRoundState())
    expect(r.webhook).toBe(1)
    expect(await settings()).toMatchObject({ webhookStatus: 'ERROR', webhookError: 'webhook_missing' })
    expect(chamadas('reactivateWebhook')).toBe(0)
  })

  test('chave recusada na verificação: ERROR', async () => {
    await ligarWebhook()
    c.fake.failNext('getWebhook', new IntegrationError('revoked', 'chave'))
    await billingRound(OK, newBillingRoundState())
    expect(await settings()).toMatchObject({ webhookStatus: 'ERROR', webhookError: 'revoked' })
  })

  test.each([
    ['webhook que sumiu', null],
    ['chave recusada', 'revoked'],
  ] as const)('desconectar durante a verificação (%s) não é desfeito pelo resultado dela', async (_nome, falha) => {
    await ligarWebhook()
    const orig = c.fake.getWebhook.bind(c.fake)
    c.fake.getWebhook = async (...a) => {
      await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'DISCONNECTED', apiKeyEnc: null, webhookId: null, webhookTokenHash: null } })
      if (falha === 'revoked') throw new IntegrationError('revoked', 'chave')
      await orig(...a)
      return null
    }
    await billingRound(OK, newBillingRoundState())
    expect(await settings()).toMatchObject({ webhookStatus: 'DISCONNECTED', webhookError: null, webhookId: null })
  })

  test('Asaas fora do ar na verificação: o status não muda', async () => {
    await ligarWebhook()
    c.fake.failNext('getWebhook', new IntegrationError('unavailable', 'fora'))
    const r = await billingRound(OK, newBillingRoundState())
    expect(r.webhook).toBe(0)
    expect((await settings()).webhookStatus).toBe('ACTIVE')
  })

  test('reprocessa evento pendente com mais de 2 min a cada 5 min', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED', paidDate: '2026-12-07', netValueCents: 9800 })
    await storeWebhookEvent({ id: 'evt_a', event: 'PAYMENT_RECEIVED', payment: { id: c.asaasPaymentId } }, new Date(Date.now() - 10 * 60_000))
    const state = newBillingRoundState()
    const r = await billingRound(OK, state)
    expect(r).toMatchObject({ reprocessados: 1, pendentes: 0 })
    expect((await pagamento()).status).toBe('RECEIVED')
    // O portão de 5 min: nada de novo na rodada seguinte.
    const gets = chamadas('getPayment')
    await billingRound(min(OK, 1), state)
    expect(chamadas('getPayment')).toBe(gets)
  })

  test('o teto de tempo interrompe o lote: o evento seguinte fica para a próxima rodada', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED', paidDate: '2026-12-07', netValueCents: 9800 })
    const velho = new Date(Date.now() - 10 * 60_000)
    await storeWebhookEvent({ id: 'evt_a', event: 'PAYMENT_RECEIVED', payment: { id: c.asaasPaymentId } }, velho)
    await storeWebhookEvent({ id: 'evt_b', event: 'PAYMENT_RECEIVED', payment: { id: c.asaasPaymentId } }, new Date(velho.getTime() + 1000))
    // Só o reprocessamento está no portão; o relógio da rodada passa do teto depois do primeiro evento.
    const state = { lastReprocess: Number.NEGATIVE_INFINITY, lastHealth: OK.getTime() }
    let leituras = 0
    const r = await billingRound(OK, state, { budgetMs: 50, elapsedMs: () => (leituras++ === 0 ? 0 : 100) })
    expect(r.reprocessados).toBe(1)
    const eventos = await prisma.billingEvent.findMany({ orderBy: { receivedAt: 'asc' } })
    expect(eventos.map((e) => e.processedAt !== null)).toEqual([true, false])
  })

  test('sem integração conectada: zeros e nenhuma chamada ao Asaas', async () => {
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'DISCONNECTED', apiKeyEnc: null } })
    const fake = fakeAsaas()
    setIntegrationsForTests({ asaas: fake })
    expect(await billingRound(OK, newBillingRoundState())).toEqual({ reprocessados: 0, pendentes: 0, webhook: 0 })
    expect(fake.calls).toHaveLength(0)
  })
})
