import { readFileSync } from 'node:fs'
import { describe, expect, test, vi } from 'vitest'
import { createAsaasGateway, ASAAS_USER_AGENT } from '@/server/integrations/asaas'
import { IntegrationError } from '@/server/integrations/errors'
import { ASAAS_WEBHOOK_EVENTS, type AsaasCreds } from '@/server/integrations/index'
import { withRetry } from '@/server/integrations/retry'

const KEY = '$aact_hmlg_chave-secreta-0123456789'
const SANDBOX: AsaasCreds = { apiKey: KEY, environment: 'SANDBOX' }
const PROD: AsaasCreds = { apiKey: KEY, environment: 'PRODUCTION' }

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const rawPayment = (over: Record<string, unknown> = {}) => ({
  id: 'pay_1',
  subscription: 'sub_1',
  customer: 'cus_1',
  status: 'PENDING',
  deleted: false,
  value: 149.9,
  dueDate: '2026-12-10',
  billingType: 'BOLETO',
  cycle: 'MONTHLY',
  ...over,
})
const setup = (...responses: (() => Response)[]) => {
  const queue = [...responses]
  const fetchMock = vi.fn<typeof fetch>(async () => (queue.shift() ?? (() => json({})))())
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined)
  return { gw: createAsaasGateway({ fetch: fetchMock, sleep }), fetchMock, sleep }
}
const urlOf = (m: ReturnType<typeof setup>['fetchMock'], n = 0) => String(m.mock.calls[n]?.[0])
const initOf = (m: ReturnType<typeof setup>['fetchMock'], n = 0) => m.mock.calls[n]?.[1] as RequestInit

describe('gateway do Asaas: pedido', () => {
  test('sandbox e produção usam a base certa; envia access_token e User-Agent', async () => {
    const a = setup(() => json({ data: [], hasMore: false }))
    await a.gw.findSubscriptionByReference(SANDBOX, 'ref-1')
    expect(urlOf(a.fetchMock)).toMatch(/^https:\/\/api-sandbox\.asaas\.com\/v3\/subscriptions\?/)
    expect(urlOf(a.fetchMock)).toContain('externalReference=ref-1')
    const h = initOf(a.fetchMock).headers as Record<string, string>
    expect(h.access_token).toBe(KEY)
    expect(h['user-agent']).toBe(ASAAS_USER_AGENT)
    const b = setup(() => json({ data: [], hasMore: false }))
    await b.gw.findSubscriptionByReference(PROD, 'ref-1')
    expect(urlOf(b.fetchMock)).toMatch(/^https:\/\/api\.asaas\.com\/v3\/subscriptions\?/)
  })

  test('o User-Agent acompanha a versão do package.json', () => {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
    expect(ASAAS_USER_AGENT).toBe(`AgendaFlui/${version}`)
  })

  test('createSubscription manda valor em reais, ciclo mensal, multa e juros em percentual', async () => {
    const t = setup(() => json({ id: 'sub_1', customer: 'cus_1', status: 'ACTIVE', value: 149.9, nextDueDate: '2026-12-10', billingType: 'PIX', externalReference: 'loc-1' }))
    const sub = await t.gw.createSubscription(SANDBOX, {
      customerId: 'cus_1', billingType: 'PIX', cycle: 'MONTHLY', valueCents: 14990, nextDueDate: '2026-12-10', description: 'Mensalidade', externalReference: 'loc-1', fineBp: 200, interestMonthBp: 100,
    })
    expect(JSON.parse(String(initOf(t.fetchMock).body))).toMatchObject({
      customer: 'cus_1', billingType: 'PIX', value: 149.9, cycle: 'MONTHLY', nextDueDate: '2026-12-10', externalReference: 'loc-1', fine: { value: 2 }, interest: { value: 1 },
    })
    expect(sub).toMatchObject({ id: 'sub_1', valueCents: 14990, deleted: false, status: 'ACTIVE' })
  })

  test('createWebhook envia exatamente ASAAS_WEBHOOK_EVENTS; nenhum evento tem curinga', async () => {
    const t = setup(() => json({ id: 'wh_1' }))
    await t.gw.createWebhook(SANDBOX, { url: 'https://x.test/hook', email: 'a@b.test', authToken: 'tok', events: ASAAS_WEBHOOK_EVENTS })
    const body = JSON.parse(String(initOf(t.fetchMock).body)) as { events: string[]; name: string; apiVersion: number }
    expect(body.events).toEqual([...ASAAS_WEBHOOK_EVENTS])
    expect(body).toMatchObject({ name: 'AgendaFlui', apiVersion: 3 })
    expect(ASAAS_WEBHOOK_EVENTS.length).toBeGreaterThan(0)
    expect(ASAAS_WEBHOOK_EVENTS.some((e) => e.includes('*'))).toBe(false)
  })
})

describe('gateway do Asaas: resposta', () => {
  test('getPayment converte reais em centavos por texto e lê deleted, estornos e data de pagamento', async () => {
    const t = setup(() => json(rawPayment({ deleted: true, netValue: 147.1, refunds: [{ value: 10.1 }, { value: 0.29 }], clientPaymentDate: '2026-12-09', paymentDate: '2026-12-10' })))
    expect(await t.gw.getPayment(SANDBOX, 'pay_1')).toMatchObject({
      valueCents: 14990, netValueCents: 14710, refundedCents: 1039, deleted: true, paidDate: '2026-12-09', billingType: 'BOLETO', subscriptionId: 'sub_1', customerId: 'cus_1',
    })
  })

  test('refundedCents soma só estornos DONE (sem status conta)', async () => {
    const t = setup(() => json(rawPayment({ refunds: [{ value: 10, status: 'DONE' }, { value: 5, status: 'CANCELLED' }, { value: 2, status: 'PENDING' }, { value: 1 }] })))
    expect((await t.gw.getPayment(SANDBOX, 'pay_1')).refundedCents).toBe(1100)
  })

  test('sem refunds, netValue e datas: zero, nulo e nulo', async () => {
    const t = setup(() => json(rawPayment({ deleted: undefined })))
    expect(await t.gw.getPayment(SANDBOX, 'pay_1')).toMatchObject({ refundedCents: 0, netValueCents: null, paidDate: null, deleted: false, originalDueDate: null })
  })

  test('resposta fora do formato é invalid_response', async () => {
    const t = setup(() => json({ id: 'pay_1' }))
    await expect(t.gw.getPayment(SANDBOX, 'pay_1')).rejects.toMatchObject({ code: 'invalid_response' })
  })

  test('listSubscriptionPayments segue a paginação', async () => {
    const t = setup(
      () => json({ data: [rawPayment({ id: 'a' })], hasMore: true }),
      () => json({ data: [rawPayment({ id: 'b' })], hasMore: false }),
    )
    expect((await t.gw.listSubscriptionPayments(SANDBOX, 'sub_1')).map((p) => p.id)).toEqual(['a', 'b'])
    expect(urlOf(t.fetchMock, 1)).toContain('offset=100')
  })

  test('getPix: 400 e 404 dão null; 200 dá o payload', async () => {
    const t = setup(() => json({ errors: [{ code: 'x', description: 'sem pix' }] }, 400), () => json({}, 404), () => json({ payload: '0002', expirationDate: '2026-12-31 23:59:59', encodedImage: 'x' }))
    expect(await t.gw.getPix(SANDBOX, 'p')).toBeNull()
    expect(await t.gw.getPix(SANDBOX, 'p')).toBeNull()
    expect(await t.gw.getPix(SANDBOX, 'p')).toEqual({ payload: '0002', expiresAt: '2026-12-31 23:59:59' })
  })

  test('excluir já excluído (404) é sucesso, inclusive o webhook; getWebhook 404 dá null', async () => {
    const t = setup(() => json({}, 404), () => json({}, 404), () => json({}, 404), () => json({}, 404))
    await expect(t.gw.deleteSubscription(SANDBOX, 's')).resolves.toBeUndefined()
    await expect(t.gw.deletePayment(SANDBOX, 'p')).resolves.toBeUndefined()
    await expect(t.gw.deleteWebhook(SANDBOX, 'w')).resolves.toBeUndefined()
    expect(await t.gw.getWebhook(SANDBOX, 'w')).toBeNull()
  })

  test('getAccount: nome da conta e chave PIX ativa; sem permissão nos dados comerciais cai na listagem', async () => {
    const a = setup(() => json({ companyName: 'Flui LTDA' }), () => json({ data: [{ status: 'ACTIVE' }] }), () => json({ data: [{ id: 'w_1' }] }))
    expect(await a.gw.getAccount(SANDBOX)).toEqual({ accountName: 'Flui LTDA', pixKeyOk: true, accountId: 'w_1' })
    const b = setup(() => json({}, 403), () => json({ data: [] }), () => json({ data: [{ status: 'AWAITING_ACTIVATION' }] }))
    expect(await b.gw.getAccount(SANDBOX)).toEqual({ accountName: 'Conta Asaas', pixKeyOk: false, accountId: null })
  })

  test('getAccount: falha ao consultar as chaves PIX dá pixKeyOk null; revoked sobe', async () => {
    const a = setup(() => json({ companyName: 'Flui LTDA' }), () => json({}, 500), () => json({}, 500), () => json({}, 500), () => json({}, 500))
    expect(await a.gw.getAccount(SANDBOX)).toEqual({ accountName: 'Flui LTDA', pixKeyOk: null, accountId: null })
    const b = setup(() => json({ companyName: 'Flui LTDA' }), () => json({}, 401))
    await expect(b.gw.getAccount(SANDBOX)).rejects.toMatchObject({ code: 'revoked' })
  })
})

describe('gateway do Asaas: repetição e erros', () => {
  test('POST com 503 faz uma chamada só', async () => {
    const t = setup(() => json({}, 503))
    await expect(
      t.gw.createSubscription(SANDBOX, { customerId: 'c', billingType: 'PIX', cycle: 'MONTHLY', valueCents: 100, nextDueDate: '2026-12-10', description: 'd', externalReference: 'r', fineBp: 0, interestMonthBp: 0 }),
    ).rejects.toMatchObject({ code: 'unavailable' })
    expect(t.fetchMock).toHaveBeenCalledTimes(1)
  })

  test('GET com 503, 503, 200 faz três chamadas e tem sucesso, com espera crescente', async () => {
    const t = setup(() => json({}, 503), () => json({}, 503), () => json(rawPayment()))
    expect((await t.gw.getPayment(SANDBOX, 'pay_1')).id).toBe('pay_1')
    expect(t.fetchMock).toHaveBeenCalledTimes(3)
    expect(t.sleep.mock.calls.map((c) => c[0])).toEqual([500, 1000])
  })

  test('GET que só dá 5xx desiste como unavailable', async () => {
    const t = setup(() => json({}, 500), () => json({}, 500), () => json({}, 500), () => json({}, 500), () => json({}, 500))
    await expect(t.gw.getPayment(SANDBOX, 'p')).rejects.toMatchObject({ code: 'unavailable' })
    expect(t.fetchMock).toHaveBeenCalledTimes(4)
  })

  test('429 com Retry-After: 2 espera 2000 ms e repete (até em POST); o teto é 10 s', async () => {
    const t = setup(() => json({}, 429, { 'Retry-After': '2' }), () => json({ id: 'cus_1' }))
    await t.gw.createCustomer(SANDBOX, { name: 'n', cpfCnpj: '1', email: null, mobilePhone: null, externalReference: 'r', notificationDisabled: true })
    expect(t.sleep).toHaveBeenCalledWith(2000)
    expect(t.fetchMock).toHaveBeenCalledTimes(2)
    const u = setup(() => json({}, 429, { 'RateLimit-Reset': '60' }), () => json(rawPayment()))
    await u.gw.getPayment(SANDBOX, 'p')
    expect(u.sleep).toHaveBeenCalledWith(10_000)
  })

  test('falha de rede em GET repete; em POST não', async () => {
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    const sleep = vi.fn(async () => undefined)
    const gw = createAsaasGateway({ fetch: down as unknown as typeof fetch, sleep })
    await expect(gw.getPayment(SANDBOX, 'p')).rejects.toMatchObject({ code: 'unavailable' })
    expect(down).toHaveBeenCalledTimes(4)
    down.mockClear()
    await expect(gw.createCustomer(SANDBOX, { name: 'n', cpfCnpj: '1', email: null, mobilePhone: null, externalReference: 'r', notificationDisabled: true })).rejects.toMatchObject({ code: 'unavailable' })
    expect(down).toHaveBeenCalledTimes(1)
  })

  test('401 é revoked e a chave nunca aparece na mensagem', async () => {
    const t = setup(() => json({ errors: [{ code: 'invalid_access_token', description: `chave ${KEY} inválida` }] }, 401))
    const err = await t.gw.getPayment(SANDBOX, 'p').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(IntegrationError)
    expect((err as IntegrationError).code).toBe('revoked')
    expect((err as IntegrationError).message).not.toContain(KEY)
  })

  test('400 com invalid_cpfCnpj é rejected com field document, sem texto do Asaas', async () => {
    const t = setup(() => json({ errors: [{ code: 'invalid_cpfCnpj', description: 'O CPF/CNPJ informado é inválido.' }] }, 400))
    const err = (await t.gw.createCustomer(SANDBOX, { name: 'n', cpfCnpj: '1', email: null, mobilePhone: null, externalReference: 'r', notificationDisabled: true }).catch((e: unknown) => e)) as IntegrationError
    expect(err).toMatchObject({ code: 'rejected', field: 'document' })
    expect(err.message).not.toContain('inválido')
  })

  test.each([
    ['invalid_object', 'A data de vencimento não pode ser anterior à data atual (dueDate)', 'dueDate'],
    ['invalid_value', 'O valor deve ser maior que zero', 'value'],
    ['invalid_email', 'E-mail inválido', 'email'],
    ['invalid_mobilePhone', 'Celular inválido', 'phone'],
  ])('400 %s mapeia para o campo %s', async (code, description, field) => {
    const t = setup(() => json({ errors: [{ code, description }] }, 400))
    await expect(t.gw.updatePayment(SANDBOX, 'p', { dueDate: '2020-01-01' })).rejects.toMatchObject({ code: 'rejected', field })
  })

  test('400 que não dá para mapear é rejected sem campo e sem texto do Asaas', async () => {
    const t = setup(() => json({ errors: [{ code: 'misterio', description: 'texto do provedor' }] }, 400))
    const err = (await t.gw.refundPayment(SANDBOX, 'p').catch((e: unknown) => e)) as IntegrationError
    expect(err).toMatchObject({ code: 'rejected', message: 'O Asaas recusou os dados enviados.' })
    expect(err.field).toBeUndefined()
  })
})

describe('withRetry', () => {
  test('429 esgotado devolve a resposta 429 (quem chama traduz)', async () => {
    const sleep = vi.fn(async () => undefined)
    const call = vi.fn(async () => new Response(null, { status: 429 }))
    expect((await withRetry('GET', call, { sleep })).status).toBe(429)
    expect(call).toHaveBeenCalledTimes(4)
  })

  test('getAccount: lê o id da carteira em /wallets; falha ou resposta vazia dá accountId null; revoked sobe', async () => {
    const a = setup(() => json({ companyName: 'Flui LTDA' }), () => json({ data: [] }), () => json({ data: [{ id: 'w_9' }, { id: 'w_10' }] }))
    expect(await a.gw.getAccount(SANDBOX)).toMatchObject({ accountId: 'w_9' })
    expect(urlOf(a.fetchMock, 2)).toMatch(/\/v3\/wallets$/)
    const b = setup(() => json({ companyName: 'Flui LTDA' }), () => json({ data: [] }), () => json({}, 500), () => json({}, 500), () => json({}, 500), () => json({}, 500))
    expect(await b.gw.getAccount(SANDBOX)).toMatchObject({ accountId: null })
    const c = setup(() => json({ companyName: 'Flui LTDA' }), () => json({ data: [] }), () => json({ data: [] }))
    expect(await c.gw.getAccount(SANDBOX)).toMatchObject({ accountId: null })
    const d = setup(() => json({ companyName: 'Flui LTDA' }), () => json({ data: [] }), () => json({}, 401))
    await expect(d.gw.getAccount(SANDBOX)).rejects.toMatchObject({ code: 'revoked' })
  })
})
