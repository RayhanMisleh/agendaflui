import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { prisma } from '@/server/db/client'
import { processEvent, processPendingEvents, recordSyntheticEvent, storeWebhookEvent } from '@/server/domain/platform/billing/events'
import { applyPayment, applySubscription } from '@/server/domain/platform/billing/sync'
import { IntegrationError, setIntegrationsForTests } from '@/server/integrations'
import { dbDateToLocal } from '@/server/time'
import { resetDb } from '../setup/db'
import { CREDS, cenaCobranca, type CenaCobranca } from '../setup/billing'

const NOW = new Date('2026-12-07T15:00:00Z')
const MAIS_3_MIN = new Date(NOW.getTime() + 3 * 60_000)

let c: CenaCobranca

beforeEach(async () => {
  await resetDb()
  c = await cenaCobranca()
})
afterEach(() => setIntegrationsForTests(null))

let seq = 0
async function evento(type: string, body: Record<string, unknown> = {}, id = `evt_${++seq}`): Promise<string> {
  const r = await storeWebhookEvent({ id, event: type, ...body }, NOW)
  if (r === null) throw new Error('evento sem tipo')
  return r.id
}
const pagamento = (asaasId = c.asaasPaymentId) => ({ payment: { id: asaasId } })
const linha = () => prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })

describe('gravação do evento', () => {
  test('o mesmo evento duas vezes: uma linha, segundo com isNew false', async () => {
    const a = await storeWebhookEvent({ id: 'evt_x', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } }, NOW)
    const b = await storeWebhookEvent({ id: 'evt_x', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } }, NOW)
    expect(a?.isNew).toBe(true)
    expect(b).toEqual({ id: a?.id, isNew: false })
    expect(await prisma.billingEvent.count({ where: { eventId: 'evt_x' } })).toBe(1)
  })

  test('sem id usa o SHA-256 do corpo; sem event devolve null', async () => {
    const a = await storeWebhookEvent({ event: 'PAYMENT_CREATED' }, NOW)
    const b = await storeWebhookEvent({ event: 'PAYMENT_CREATED' }, NOW)
    expect(a?.isNew).toBe(true)
    expect(b?.isNew).toBe(false)
    const row = await prisma.billingEvent.findUniqueOrThrow({ where: { id: a?.id } })
    expect(row.eventId).toMatch(/^[0-9a-f]{64}$/)
    expect(row.source).toBe('WEBHOOK')
    expect(await storeWebhookEvent({ id: 'evt_y' }, NOW)).toBeNull()
    expect(await storeWebhookEvent('texto', NOW)).toBeNull()
    expect(await storeWebhookEvent(null, NOW)).toBeNull()
  })

  test('evento sintético: eventId synthetic:<uuid> e fonte SYNTHETIC', async () => {
    const id = await prisma.$transaction((tx) => recordSyntheticEvent(tx, { type: 'PAYMENT_UPDATED', paymentId: c.asaasPaymentId }, NOW))
    const row = await prisma.billingEvent.findUniqueOrThrow({ where: { id } })
    expect(row.eventId).toMatch(/^synthetic:[0-9a-f-]{36}$/)
    expect(row.source).toBe('SYNTHETIC')
    expect(await processEvent(id, NOW)).toBe('applied')
  })
})

describe('pagamentos', () => {
  test('PAYMENT_RECEIVED: mês RECEIVED com paidAt', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED', paidDate: '2026-12-07', netValueCents: 9800 })
    expect(await processEvent(await evento('PAYMENT_RECEIVED', pagamento()), NOW)).toBe('applied')
    const p = await linha()
    expect(p.status).toBe('RECEIVED')
    expect(p.paidAt).not.toBeNull()
    expect(p.netValueCents).toBe(9800)
    expect(p.stateFetchedAt).toEqual(NOW)
    const ev = await prisma.billingEvent.findFirstOrThrow()
    expect(ev.processedAt).not.toBeNull()
  })

  test('o corpo do evento é ignorado: vale a consulta ao Asaas', async () => {
    const id = await evento('PAYMENT_RECEIVED', { payment: { id: c.asaasPaymentId, status: 'RECEIVED', value: 1 } })
    await processEvent(id, NOW)
    expect((await linha()).status).toBe('PENDING')
  })

  test('PAYMENT_DELETED (deleted: true) cancela o mês', async () => {
    c.fake.setPayment(c.asaasPaymentId, { deleted: true, status: 'PENDING' })
    await processEvent(await evento('PAYMENT_DELETED', pagamento()), NOW)
    expect((await linha()).status).toBe('CANCELED')
  })

  test('leitura mais antiga não regride uma mais nova (RECEIVED_IN_CASH x OVERDUE atrasado)', async () => {
    const t1 = new Date('2026-12-07T10:00:05Z')
    const t0 = new Date('2026-12-07T10:00:01Z')
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED_IN_CASH', paidDate: '2026-12-07' })
    expect(await applyPayment(c.asaasPaymentId, { creds: CREDS, now: t1, eventType: 'PAYMENT_RECEIVED_IN_CASH' })).toBe('applied')
    c.fake.setPayment(c.asaasPaymentId, { status: 'OVERDUE', paidDate: null })
    expect(await applyPayment(c.asaasPaymentId, { creds: CREDS, now: t0, eventType: 'PAYMENT_OVERDUE' })).toBe('stale')
    const p = await linha()
    expect(p.status).toBe('RECEIVED_IN_CASH')
    expect(p.stateFetchedAt).toEqual(t1)
  })

  test('descartada por ser antiga, o evento termina processado', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { stateFetchedAt: new Date('2026-12-08T00:00:00Z') } })
    c.fake.setPayment(c.asaasPaymentId, { status: 'OVERDUE' })
    const id = await evento('PAYMENT_OVERDUE', pagamento())
    expect(await processEvent(id, NOW)).toBe('ignored')
    expect((await prisma.billingEvent.findUniqueOrThrow({ where: { id } })).processedAt).not.toBeNull()
    expect((await linha()).status).toBe('PENDING')
  })

  test('reversão: RECEIVED volta a PENDING com leitura mais nova e zera o paidAt', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED', paidDate: '2026-12-07' })
    await processEvent(await evento('PAYMENT_RECEIVED', pagamento()), NOW)
    expect((await linha()).status).toBe('RECEIVED')
    c.fake.setPayment(c.asaasPaymentId, { status: 'PENDING', paidDate: null })
    await processEvent(await evento('PAYMENT_RECEIVED_IN_CASH_UNDONE', pagamento()), MAIS_3_MIN)
    const p = await linha()
    expect(p.status).toBe('PENDING')
    expect(p.paidAt).toBeNull()
  })

  test('estorno parcial pelo valor estornado', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'REFUNDED', refundedCents: 4000 })
    await processEvent(await evento('PAYMENT_PARTIALLY_REFUNDED', pagamento()), NOW)
    expect((await linha()).status).toBe('PARTIALLY_REFUNDED')
  })

  test('valor ou vencimento que muda zera PIX e linha digitável', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { pixPayload: 'pix', pixExpiresAt: NOW, identificationField: '123' } })
    c.fake.setPayment(c.asaasPaymentId, { dueDate: '2026-12-11' })
    await processEvent(await evento('PAYMENT_UPDATED', pagamento()), NOW)
    const p = await linha()
    expect(dbDateToLocal(p.dueDate)).toBe('2026-12-11')
    expect([p.pixPayload, p.pixExpiresAt, p.identificationField]).toEqual([null, null, null])
  })

  test('vencimento e valor iguais mantêm os dados do PIX', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { pixPayload: 'pix', identificationField: '123' } })
    await processEvent(await evento('PAYMENT_UPDATED', pagamento()), NOW)
    const p = await linha()
    expect([p.pixPayload, p.identificationField]).toEqual(['pix', '123'])
  })

  test('PAYMENT_BANK_SLIP_VIEWED grava viewedAt sem consultar o Asaas', async () => {
    expect(await processEvent(await evento('PAYMENT_BANK_SLIP_VIEWED', pagamento()), NOW)).toBe('applied')
    expect((await linha()).viewedAt).toEqual(NOW)
    expect(c.fake.calls.filter((x) => x.op === 'getPayment')).toHaveLength(0)
  })

  test('PAYMENT_CREATED de mês novo com vencimento em sábado: cria, ajusta para segunda e não repete o PUT', async () => {
    const novo = c.fake.addSubscriptionPayment(c.asaasSubscriptionId, '2027-01-02')
    const id = await evento('PAYMENT_CREATED', pagamento(novo.id))
    expect(await processEvent(id, NOW)).toBe('applied')
    const p = await prisma.billingPayment.findUniqueOrThrow({ where: { asaasPaymentId: novo.id } })
    expect(dbDateToLocal(p.originalDueDate)).toBe('2027-01-02')
    expect(dbDateToLocal(p.dueDate)).toBe('2027-01-04')
    expect(p.status).toBe('PENDING')
    expect(p.valueCents).toBe(9900)
    expect(c.fake.calls.filter((x) => x.op === 'updatePayment')).toEqual([{ op: 'updatePayment', args: { id: novo.id, dueDate: '2027-01-04' } }])
    // Outro aviso do mesmo mês: o Asaas já está em dia útil, nenhum PUT novo.
    await processEvent(await evento('PAYMENT_UPDATED', pagamento(novo.id)), MAIS_3_MIN)
    expect(c.fake.calls.filter((x) => x.op === 'updatePayment')).toHaveLength(1)
  })

  test('mês novo cujo alvo de lembrete já passou registra SKIPPED/before_creation', async () => {
    const novo = c.fake.addSubscriptionPayment(c.asaasSubscriptionId, '2026-12-08')
    await processEvent(await evento('PAYMENT_CREATED', pagamento(novo.id)), NOW)
    const p = await prisma.billingPayment.findUniqueOrThrow({ where: { asaasPaymentId: novo.id } })
    const lembretes = await prisma.billingReminder.findMany({ where: { paymentId: p.id } })
    expect(lembretes.length).toBeGreaterThan(0)
    expect(lembretes.every((r) => r.status === 'SKIPPED' && r.skipReason === 'before_creation' && r.adminId === null)).toBe(true)
  })

  test('erro 400 no PUT do dia útil não derruba o mês: cria com o vencimento do Asaas', async () => {
    const novo = c.fake.addSubscriptionPayment(c.asaasSubscriptionId, '2027-01-02')
    c.fake.failNext('updatePayment', new IntegrationError('rejected', 'recusado'))
    expect(await processEvent(await evento('PAYMENT_CREATED', pagamento(novo.id)), NOW)).toBe('applied')
    const p = await prisma.billingPayment.findUniqueOrThrow({ where: { asaasPaymentId: novo.id } })
    expect(dbDateToLocal(p.dueDate)).toBe('2027-01-02')
    expect(dbDateToLocal(p.originalDueDate)).toBe('2027-01-02')
  })

  test('PAYMENT_CREATED de cobrança avulsa desconhecida é ignorado', async () => {
    c.fake.payments.set('pay_avulso', { ...[...c.fake.payments.values()][0]!, id: 'pay_avulso', subscriptionId: null })
    expect(await processEvent(await evento('PAYMENT_CREATED', pagamento('pay_avulso')), NOW)).toBe('ignored')
    expect(await prisma.billingPayment.count()).toBe(1)
  })

  test('mês de assinatura de outra conta ou já cancelada é ignorado', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { status: 'CANCELED', canceledAt: NOW } })
    const novo = c.fake.addSubscriptionPayment(c.asaasSubscriptionId, '2027-01-11')
    expect(await processEvent(await evento('PAYMENT_CREATED', pagamento(novo.id)), NOW)).toBe('ignored')
    expect(await prisma.billingPayment.count()).toBe(1)
  })

  test('evento processado não é aplicado de novo', async () => {
    const id = await evento('PAYMENT_RECEIVED', pagamento())
    await processEvent(id, NOW)
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED' })
    expect(await processEvent(id, MAIS_3_MIN)).toBe('ignored')
    expect((await linha()).status).toBe('PENDING')
  })

  test('integração desconectada: o evento é descartado como processado', async () => {
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'DISCONNECTED' } })
    const id = await evento('PAYMENT_RECEIVED', pagamento())
    expect(await processEvent(id, NOW)).toBe('ignored')
    expect((await prisma.billingEvent.findUniqueOrThrow({ where: { id } })).processedAt).not.toBeNull()
  })
})

describe('falha e fila', () => {
  test('falha do gateway: pending, attempts 1, erro curto e sem processedAt; 8 tentativas e sai da fila', async () => {
    const id = await evento('PAYMENT_RECEIVED', pagamento())
    for (let i = 1; i <= 8; i++) {
      c.fake.failNext('getPayment', new IntegrationError('timeout', 'texto do provedor'))
      expect(await processEvent(id, NOW)).toBe('pending')
      const ev = await prisma.billingEvent.findUniqueOrThrow({ where: { id } })
      expect(ev.attempts).toBe(i)
      expect(ev.processedAt).toBeNull()
      expect(ev.error).toBe('timeout')
    }
    expect(await processPendingEvents(MAIS_3_MIN)).toEqual({ reprocessados: 0, pendentes: 0 })
  })

  test('processPendingEvents só pega eventos com mais de 2 minutos', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED' })
    const id = await evento('PAYMENT_RECEIVED', pagamento())
    expect(await processPendingEvents(new Date(NOW.getTime() + 60_000))).toEqual({ reprocessados: 0, pendentes: 0 })
    expect(await processPendingEvents(MAIS_3_MIN)).toEqual({ reprocessados: 1, pendentes: 0 })
    expect((await prisma.billingEvent.findUniqueOrThrow({ where: { id } })).processedAt).not.toBeNull()
    expect((await linha()).status).toBe('RECEIVED')
  })

  test('o limite do lote vale', async () => {
    for (let i = 0; i < 3; i++) await evento('PAYMENT_BANK_SLIP_VIEWED', pagamento())
    expect(await processPendingEvents(MAIS_3_MIN, { limit: 2 })).toEqual({ reprocessados: 2, pendentes: 0 })
  })
})

describe('assinatura local ainda CREATING (Review Focus 2)', () => {
  test('o evento do primeiro mês fica pendente e entra depois que a assinatura vira ACTIVE', async () => {
    await resetDb()
    c = await cenaCobranca({ subscriptionStatus: 'CREATING' })
    const id = await evento('PAYMENT_CREATED', pagamento())
    expect(await processEvent(id, NOW)).toBe('pending')
    let ev = await prisma.billingEvent.findUniqueOrThrow({ where: { id } })
    expect(ev.processedAt).toBeNull()
    expect(ev.attempts).toBe(1)
    expect(await prisma.billingPayment.count()).toBe(0)

    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { status: 'ACTIVE', asaasSubscriptionId: c.asaasSubscriptionId } })
    expect(await processPendingEvents(MAIS_3_MIN)).toEqual({ reprocessados: 1, pendentes: 0 })
    ev = await prisma.billingEvent.findUniqueOrThrow({ where: { id } })
    expect(ev.processedAt).not.toBeNull()
    const p = await prisma.billingPayment.findUniqueOrThrow({ where: { asaasPaymentId: c.asaasPaymentId } })
    expect(p.subscriptionId).toBe(c.subscriptionId)
  })
})

describe('assinaturas', () => {
  test('SUBSCRIPTION_DELETED cancela a assinatura local', async () => {
    expect(await processEvent(await evento('SUBSCRIPTION_DELETED', { subscription: { id: c.asaasSubscriptionId } }), NOW)).toBe('applied')
    const s = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    expect(s.status).toBe('CANCELED')
    expect(s.canceledAt).toEqual(NOW)
  })

  test('SUBSCRIPTION_INACTIVATED também cancela', async () => {
    await processEvent(await evento('SUBSCRIPTION_INACTIVATED', { subscription: { id: c.asaasSubscriptionId } }), NOW)
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })).status).toBe('CANCELED')
  })

  test('SUBSCRIPTION_UPDATED lê o Asaas e atualiza valor e forma, sem mexer em firstDueDate', async () => {
    c.fake.subscriptions.set(c.asaasSubscriptionId, { ...c.fake.subscriptions.get(c.asaasSubscriptionId)!, valueCents: 12900, billingType: 'BOLETO', nextDueDate: '2027-02-15' })
    expect(await processEvent(await evento('SUBSCRIPTION_UPDATED', { subscription: { id: c.asaasSubscriptionId } }), NOW)).toBe('applied')
    const s = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    expect(s.valueCents).toBe(12900)
    expect(s.method).toBe('BOLETO')
    expect(dbDateToLocal(s.firstDueDate)).toBe('2026-12-10')
  })

  test('SUBSCRIPTION_UPDATED não rebaixa PIX_BOLETO quando o Asaas diz BOLETO', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { method: 'PIX_BOLETO' } })
    c.fake.subscriptions.set(c.asaasSubscriptionId, { ...c.fake.subscriptions.get(c.asaasSubscriptionId)!, billingType: 'BOLETO' })
    await applySubscription(c.asaasSubscriptionId, { creds: CREDS, now: NOW, eventType: 'SUBSCRIPTION_UPDATED' })
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })).method).toBe('PIX_BOLETO')
  })

  test('assinatura desconhecida e SUBSCRIPTION_CREATED são ignoradas', async () => {
    expect(await applySubscription('sub_nao_existe', { creds: CREDS, now: NOW, eventType: 'SUBSCRIPTION_DELETED' })).toBe('unknown')
    expect(await processEvent(await evento('SUBSCRIPTION_DELETED', { subscription: { id: 'sub_nao_existe' } }), NOW)).toBe('ignored')
    expect(await processEvent(await evento('SUBSCRIPTION_CREATED', { subscription: { id: c.asaasSubscriptionId } }), NOW)).toBe('ignored')
    expect((await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })).status).toBe('ACTIVE')
  })
})
