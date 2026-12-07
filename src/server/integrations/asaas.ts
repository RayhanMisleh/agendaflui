import { z } from '@/server/domain/errors'
import { centsToReais } from '@/server/domain/platform/billing/money'
import {
  commercialInfoSchema,
  errorBodySchema,
  identificationFieldSchema,
  idSchema,
  listOf,
  paymentSchema,
  pixKeysSchema,
  pixQrSchema,
  subscriptionSchema,
  walletsSchema,
  webhookSchema,
} from './asaas-schemas'
import { IntegrationError, type IntegrationErrorField } from './errors'
import { fetchWithTimeout, readJson } from './http'
import type { AsaasCreds, AsaasGateway } from './index'
import { withRetry } from './retry'

const BASES = { PRODUCTION: 'https://api.asaas.com/v3', SANDBOX: 'https://api-sandbox.asaas.com/v3' } as const
const TIMEOUT_MS = 15_000
const SERVICO = 'O Asaas'
const PAGE_SIZE = 100
const MAX_PAGES = 50
/** Mantida igual à `version` do package.json (um teste confere). */
export const ASAAS_USER_AGENT = 'AgendaFlui/0.1.0'

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
type Req = { query?: Record<string, string | number>; body?: Record<string, unknown>; tolerate?: readonly number[] }

const FIELD_MESSAGES: Record<IntegrationErrorField, string> = {
  document: 'O Asaas recusou o CPF/CNPJ informado.',
  email: 'O Asaas recusou o e-mail informado.',
  phone: 'O Asaas recusou o telefone informado.',
  dueDate: 'O Asaas recusou a data de vencimento informada.',
  value: 'O Asaas recusou o valor informado.',
}

/** Campo do formulário a que um erro do Asaas se refere (pelo `code` e pela `description`); `null` se não der para saber. */
export function fieldOfError(code: string, description: string): IntegrationErrorField | null {
  const t = `${code} ${description}`.toLowerCase()
  if (t.includes('cpf') || t.includes('cnpj')) return 'document'
  if (t.includes('duedate') || t.includes('vencimento')) return 'dueDate'
  if (t.includes('value') || t.includes('valor')) return 'value'
  if (t.includes('email') || t.includes('e-mail')) return 'email'
  if (t.includes('phone') || t.includes('telefone') || t.includes('celular')) return 'phone'
  return null
}

const invalid = (): IntegrationError => new IntegrationError('invalid_response', `${SERVICO} respondeu em um formato inesperado.`)

function parse<S extends z.ZodType>(schema: S, json: unknown): z.output<S> {
  const r = schema.safeParse(json)
  if (!r.success) throw invalid()
  return r.data
}

/** Traduz uma resposta de erro do Asaas num `IntegrationError` nosso; o texto do Asaas nunca entra na mensagem. */
async function errorFor(res: Response): Promise<IntegrationError> {
  if (res.status === 401) return new IntegrationError('revoked', `${SERVICO} recusou a chave de acesso.`)
  if (res.status === 429) return new IntegrationError('rate_limited', `${SERVICO} está limitando as chamadas. Tente de novo em instantes.`)
  if (res.status >= 500) return new IntegrationError('unavailable', `${SERVICO} está fora do ar.`)
  if (res.status === 403) return new IntegrationError('rejected', `${SERVICO} não permite esta ação com a chave atual.`)
  if (res.status === 400) {
    const body = errorBodySchema.safeParse(await res.json().catch(() => null))
    for (const e of body.success ? body.data.errors : []) {
      const field = fieldOfError(e.code, e.description)
      if (field !== null) return new IntegrationError('rejected', FIELD_MESSAGES[field], field)
    }
    return new IntegrationError('rejected', `${SERVICO} recusou os dados enviados.`)
  }
  return new IntegrationError('rejected', `${SERVICO} recusou o pedido.`)
}

/**
 * Asaas real (API v3). A chave vai só no cabeçalho `access_token`; nunca em URL, log ou mensagem de erro. Valores saem e entram por
 * texto (`centsToReais`/`reaisToCents`). Datas ficam como `YYYY-MM-DD` em texto.
 */
export function createAsaasGateway(o: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): AsaasGateway {
  const doFetch = o.fetch ?? fetch

  /** Faz a chamada com repetição; devolve a resposta 2xx, ou uma das `tolerate`; qualquer outra falha é `IntegrationError`. */
  async function send(c: AsaasCreds, method: Method, path: string, req: Req = {}): Promise<Response> {
    const url = new URL(`${BASES[c.environment]}${path}`)
    for (const [k, v] of Object.entries(req.query ?? {})) url.searchParams.set(k, String(v))
    const init: RequestInit = {
      method,
      headers: {
        access_token: c.apiKey,
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': ASAAS_USER_AGENT,
      },
      ...(req.body === undefined ? {} : { body: JSON.stringify(req.body) }),
    }
    const res = await withRetry(method, () => fetchWithTimeout(doFetch, url.toString(), init, TIMEOUT_MS, SERVICO, true), { sleep: o.sleep })
    if (res.ok || req.tolerate?.includes(res.status)) return res
    throw await errorFor(res)
  }

  const get = async <S extends z.ZodType>(c: AsaasCreds, path: string, schema: S, query?: Req['query']): Promise<z.output<S>> =>
    parse(schema, await readJson(await send(c, 'GET', path, { query }), SERVICO))

  async function listAll<S extends z.ZodType>(c: AsaasCreds, path: string, schema: S, query: Record<string, string> = {}): Promise<z.output<S>[]> {
    const all: z.output<S>[] = []
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await get(c, path, listOf(schema), { ...query, limit: PAGE_SIZE, offset: page * PAGE_SIZE })
      all.push(...r.data)
      if (!r.hasMore) return all
    }
    throw invalid()
  }

  const id = (value: string): string => encodeURIComponent(value)
  const action = async (c: AsaasCreds, method: Method, path: string, body?: Record<string, unknown>, tolerate?: readonly number[]): Promise<void> => {
    await send(c, method, path, { body, tolerate })
  }
  const percent = (bp: number): number => Number((bp / 100).toFixed(2))

  return {
    async getAccount(c) {
      let accountName = 'Conta Asaas'
      try {
        const info = await get(c, '/myAccount/commercialInfo', commercialInfoSchema)
        accountName = info.companyName ?? info.name ?? accountName
      } catch (err) {
        if (err instanceof IntegrationError && err.code === 'revoked') throw err
        await send(c, 'GET', '/payments', { query: { limit: 1 } })
      }
      let pixKeyOk: boolean | null = null
      try {
        pixKeyOk = (await get(c, '/pix/addressKeys', pixKeysSchema)).data.some((k) => k.status === 'ACTIVE')
      } catch (err) {
        if (err instanceof IntegrationError && err.code === 'revoked') throw err
      }
      let accountId: string | null = null
      try {
        accountId = (await get(c, '/wallets', walletsSchema)).data[0]?.id ?? null
      } catch (err) {
        if (err instanceof IntegrationError && err.code === 'revoked') throw err
      }
      return { accountName, pixKeyOk, accountId }
    },
    async findCustomerByReference(c, ref) {
      const r = await get(c, '/customers', listOf(idSchema), { externalReference: ref, limit: 1 })
      return r.data[0] ?? null
    },
    async createCustomer(c, i) {
      const body = {
        name: i.name,
        cpfCnpj: i.cpfCnpj,
        ...(i.email === null ? {} : { email: i.email }),
        ...(i.mobilePhone === null ? {} : { mobilePhone: i.mobilePhone }),
        externalReference: i.externalReference,
        notificationDisabled: i.notificationDisabled,
      }
      return { id: parse(idSchema, await readJson(await send(c, 'POST', '/customers', { body }), SERVICO)).id }
    },
    async createSubscription(c, i) {
      const body = {
        customer: i.customerId,
        billingType: i.billingType,
        value: centsToReais(i.valueCents),
        nextDueDate: i.nextDueDate,
        cycle: 'MONTHLY',
        description: i.description,
        externalReference: i.externalReference,
        ...(i.fineBp > 0 ? { fine: { value: percent(i.fineBp) } } : {}),
        ...(i.interestMonthBp > 0 ? { interest: { value: percent(i.interestMonthBp) } } : {}),
      }
      return parse(subscriptionSchema, await readJson(await send(c, 'POST', '/subscriptions', { body }), SERVICO))
    },
    async findSubscriptionByReference(c, ref) {
      const r = await get(c, '/subscriptions', listOf(subscriptionSchema), { externalReference: ref, limit: 10 })
      return r.data.find((s) => !s.deleted) ?? null
    },
    getSubscription: (c, sid) => get(c, `/subscriptions/${id(sid)}`, subscriptionSchema),
    listSubscriptionPayments: (c, sid) => listAll(c, `/subscriptions/${id(sid)}/payments`, paymentSchema),
    updateSubscription: (c, sid, i) => action(c, 'PUT', `/subscriptions/${id(sid)}`, { value: centsToReais(i.valueCents), updatePendingPayments: i.updatePendingPayments }),
    deleteSubscription: (c, sid) => action(c, 'DELETE', `/subscriptions/${id(sid)}`, undefined, [404]),
    getPayment: (c, pid) => get(c, `/payments/${id(pid)}`, paymentSchema),
    updatePayment: (c, pid, i) =>
      action(c, 'PUT', `/payments/${id(pid)}`, {
        ...(i.dueDate === undefined ? {} : { dueDate: i.dueDate }),
        ...(i.valueCents === undefined ? {} : { value: centsToReais(i.valueCents) }),
      }),
    async getPix(c, pid) {
      const res = await send(c, 'GET', `/payments/${id(pid)}/pixQrCode`, { tolerate: [400, 404] })
      if (!res.ok) return null
      const r = parse(pixQrSchema, await readJson(res, SERVICO))
      return { payload: r.payload, expiresAt: r.expirationDate }
    },
    async getIdentificationField(c, pid) {
      const res = await send(c, 'GET', `/payments/${id(pid)}/identificationField`, { tolerate: [400, 404] })
      if (!res.ok) return null
      return parse(identificationFieldSchema, await readJson(res, SERVICO)).identificationField
    },
    receiveInCash: (c, pid, i) =>
      action(c, 'POST', `/payments/${id(pid)}/receiveInCash`, { paymentDate: i.paymentDate, value: centsToReais(i.valueCents), notifyCustomer: false }),
    undoReceiveInCash: (c, pid) => action(c, 'POST', `/payments/${id(pid)}/undoReceivedInCash`, {}),
    refundPayment: (c, pid) => action(c, 'POST', `/payments/${id(pid)}/refund`, {}),
    deletePayment: (c, pid) => action(c, 'DELETE', `/payments/${id(pid)}`, undefined, [404]),
    restorePayment: (c, pid) => action(c, 'POST', `/payments/${id(pid)}/restore`, {}),
    async createWebhook(c, i) {
      const body = {
        name: 'AgendaFlui',
        url: i.url,
        email: i.email,
        enabled: true,
        interrupted: false,
        apiVersion: 3,
        authToken: i.authToken,
        sendType: 'SEQUENTIALLY',
        events: i.events,
      }
      return { id: parse(idSchema, await readJson(await send(c, 'POST', '/webhooks', { body }), SERVICO)).id }
    },
    async getWebhook(c, wid) {
      const res = await send(c, 'GET', `/webhooks/${id(wid)}`, { tolerate: [404] })
      if (!res.ok) return null
      return parse(webhookSchema, await readJson(res, SERVICO))
    },
    reactivateWebhook: (c, wid) => action(c, 'PUT', `/webhooks/${id(wid)}`, { enabled: true, interrupted: false }),
    deleteWebhook: (c, wid) => action(c, 'DELETE', `/webhooks/${id(wid)}`, undefined, [404]),
  }
}
