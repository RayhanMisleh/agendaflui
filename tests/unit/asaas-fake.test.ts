import { describe, expect, test } from 'vitest'
import { IntegrationError } from '@/server/integrations/errors'
import { fakeAsaas, isFakeAsaas } from '@/server/integrations/fakes'
import type { AsaasCreds } from '@/server/integrations/index'

const C: AsaasCreds = { apiKey: 'k', environment: 'SANDBOX' }
const sub = { customerId: 'cus_1', billingType: 'BOLETO' as const, cycle: 'MONTHLY' as const, valueCents: 14990, nextDueDate: '2026-12-10', description: 'd', externalReference: 'loc-1', fineBp: 0, interestMonthBp: 0 }

describe('Asaas falso', () => {
  test('createSubscription cria o primeiro pagamento em nextDueDate', async () => {
    const gw = fakeAsaas()
    expect(isFakeAsaas(gw)).toBe(true)
    const s = await gw.createSubscription(C, sub)
    const list = await gw.listSubscriptionPayments(C, s.id)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ dueDate: '2026-12-10', valueCents: 14990, status: 'PENDING', subscriptionId: s.id })
  })

  test("failNext('no_response') cria a assinatura e lança timeout; findSubscriptionByReference a acha", async () => {
    const gw = fakeAsaas()
    gw.failNext('createSubscription', 'no_response')
    await expect(gw.createSubscription(C, sub)).rejects.toMatchObject({ code: 'timeout' })
    expect(gw.subscriptions.size).toBe(1)
    expect(await gw.findSubscriptionByReference(C, 'loc-1')).toMatchObject({ externalReference: 'loc-1' })
    // a falha vale uma vez só
    await expect(gw.createSubscription(C, { ...sub, externalReference: 'loc-2' })).resolves.toBeDefined()
  })

  test('failNext com IntegrationError lança sem executar', async () => {
    const gw = fakeAsaas()
    gw.failNext('createSubscription', new IntegrationError('unavailable', 'fora'))
    await expect(gw.createSubscription(C, sub)).rejects.toMatchObject({ code: 'unavailable' })
    expect(gw.subscriptions.size).toBe(0)
  })

  test('deletePayment deixa status como estava e marca deleted; repetir não lança', async () => {
    const gw = fakeAsaas()
    const s = await gw.createSubscription(C, sub)
    const [p] = await gw.listSubscriptionPayments(C, s.id)
    await gw.deletePayment(C, p!.id)
    await gw.deletePayment(C, p!.id)
    expect(await gw.getPayment(C, p!.id)).toMatchObject({ status: 'PENDING', deleted: true })
  })

  test('getPix é null sem chave PIX para boleto e traz o código para PIX', async () => {
    const gw = fakeAsaas()
    const boleto = await gw.createSubscription(C, sub)
    const pix = await gw.createSubscription(C, { ...sub, billingType: 'PIX', externalReference: 'loc-2' })
    gw.account.pixKeyOk = false
    const [pb] = await gw.listSubscriptionPayments(C, boleto.id)
    const [pp] = await gw.listSubscriptionPayments(C, pix.id)
    expect(await gw.getPix(C, pb!.id)).toBeNull()
    expect(await gw.getPix(C, pp!.id)).not.toBeNull()
  })

  test('addSubscriptionPayment, setPayment, updateSubscription e estorno', async () => {
    const gw = fakeAsaas()
    const s = await gw.createSubscription(C, sub)
    const p2 = gw.addSubscriptionPayment(s.id, '2027-01-10')
    expect(p2).toMatchObject({ dueDate: '2027-01-10', valueCents: 14990 })
    await gw.updateSubscription(C, s.id, { valueCents: 19990, updatePendingPayments: true })
    expect((await gw.getPayment(C, p2.id)).valueCents).toBe(19990)
    gw.setPayment(p2.id, { status: 'RECEIVED' })
    await gw.refundPayment(C, p2.id)
    expect(await gw.getPayment(C, p2.id)).toMatchObject({ status: 'REFUNDED', refundedCents: 19990 })
  })

  test('webhook: criar, consultar, reativar e remover', async () => {
    const gw = fakeAsaas()
    const { id } = await gw.createWebhook(C, { url: 'https://x.test', email: 'a@b.test', authToken: 't', events: ['PAYMENT_CREATED'] })
    gw.webhooks.set(id, { ...gw.webhooks.get(id)!, interrupted: true, enabled: false })
    expect(await gw.getWebhook(C, id)).toEqual({ enabled: false, interrupted: true })
    await gw.reactivateWebhook(C, id)
    expect(await gw.getWebhook(C, id)).toEqual({ enabled: true, interrupted: false })
    await gw.deleteWebhook(C, id)
    expect(await gw.getWebhook(C, id)).toBeNull()
  })

  test('deleteSubscription marca como excluídos os pagamentos pendentes e vencidos, não os pagos', async () => {
    const gw = fakeAsaas()
    const s = await gw.createSubscription(C, sub)
    const paid = gw.addSubscriptionPayment(s.id, '2027-01-10')
    const overdue = gw.addSubscriptionPayment(s.id, '2026-11-10')
    gw.setPayment(paid.id, { status: 'RECEIVED' })
    gw.setPayment(overdue.id, { status: 'OVERDUE' })
    await gw.deleteSubscription(C, s.id)
    const list = await gw.listSubscriptionPayments(C, s.id)
    expect(list.map((p) => [p.status, p.deleted])).toEqual([['PENDING', true], ['RECEIVED', false], ['OVERDUE', true]])
  })

  test('undoReceiveInCash volta a OVERDUE se venceu antes de hoje, senão PENDING', async () => {
    const gw = fakeAsaas()
    gw.today = '2026-12-07'
    const s = await gw.createSubscription(C, sub)
    const late = gw.addSubscriptionPayment(s.id, '2026-12-01')
    const [future] = await gw.listSubscriptionPayments(C, s.id)
    for (const p of [late, future!]) {
      await gw.receiveInCash(C, p.id, { paymentDate: '2026-12-07', valueCents: p.valueCents })
      await gw.undoReceiveInCash(C, p.id)
    }
    expect((await gw.getPayment(C, late.id)).status).toBe('OVERDUE')
    expect((await gw.getPayment(C, future!.id)).status).toBe('PENDING')
  })

  test('receiveInCash rejeita pagamento já pago ou excluído e não altera o valor', async () => {
    const gw = fakeAsaas()
    const s = await gw.createSubscription(C, sub)
    const [p] = await gw.listSubscriptionPayments(C, s.id)
    await gw.receiveInCash(C, p!.id, { paymentDate: '2026-12-07', valueCents: 99999 })
    expect(await gw.getPayment(C, p!.id)).toMatchObject({ status: 'RECEIVED_IN_CASH', valueCents: 14990 })
    await expect(gw.receiveInCash(C, p!.id, { paymentDate: '2026-12-07', valueCents: 14990 })).rejects.toMatchObject({ code: 'rejected' })
    for (const status of ['RECEIVED', 'CONFIRMED'] as const) {
      const q = gw.addSubscriptionPayment(s.id, '2027-02-10')
      gw.setPayment(q.id, { status })
      await expect(gw.receiveInCash(C, q.id, { paymentDate: '2026-12-07', valueCents: 1 })).rejects.toMatchObject({ code: 'rejected' })
    }
    const d = gw.addSubscriptionPayment(s.id, '2027-03-10')
    await gw.deletePayment(C, d.id)
    await expect(gw.receiveInCash(C, d.id, { paymentDate: '2026-12-07', valueCents: 1 })).rejects.toMatchObject({ code: 'rejected' })
  })
})
