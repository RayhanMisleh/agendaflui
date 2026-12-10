import type { JWTVerifyGetKey } from 'jose'
import type { CalendarEventBody } from '@/server/calendar/event'
import { env } from '@/server/env'
import { fakeAsaas, fakeFrenet, fakeGoogleAuthority, fakeMercadoPago, fakePostalCodes } from './fakes'
import { createAsaasGateway } from './asaas'
import { createFrenetGateway } from './frenet'
import { createGoogleGateway } from './google'
import { createMercadoPagoGateway } from './mercadopago'
import { createViaCepGateway } from './viacep'

export { IntegrationError } from './errors'

/*
 * Serviços externos atrás de interfaces. Todo código do sistema chama `integrations()`, nunca `fetch` direto: em teste e em
 * desenvolvimento vale a implementação falsa (`INTEGRATIONS_MODE=fake`), em produção a real. Nenhum teste toca a rede.
 */

export type PostalCodeAddress = { street: string; district: string; city: string; state: string }

export interface PostalCodeGateway {
  /** Endereço do CEP (8 dígitos); `null` se o CEP não existe. Falha do serviço é `IntegrationError`. */
  lookup(cep: string): Promise<PostalCodeAddress | null>
}

/** Uma cotação de frete: o serviço da transportadora, o preço em centavos e o prazo em dias. */
export type FrenetService = { serviceCode: string; name: string; carrier: string; priceCents: number; days: number }

export type FrenetQuote = {
  sellerCep: string
  recipientCep: string
  invoiceValueCents: number
  items: { sku: string; quantity: number; weightKg: number; lengthCm: number; heightCm: number; widthCm: number }[]
}

export interface FrenetGateway {
  /** Serviços disponíveis para o envio; lista vazia se nenhum atende. Falha do serviço é `IntegrationError`. O token vai só no cabeçalho. */
  quote(token: string, q: FrenetQuote): Promise<FrenetService[]>
}

export type MpPaymentStatus = 'pending' | 'approved' | 'authorized' | 'in_process' | 'in_mediation' | 'rejected' | 'cancelled' | 'refunded' | 'charged_back'

/** Um pagamento como a consulta ao Mercado Pago o devolve (valor em centavos, já convertido por texto). */
export type MpPayment = {
  id: string
  status: MpPaymentStatus
  statusDetail: string | null
  amountCents: number
  currency: string
  externalReference: string | null
  approvedAt: Date | null
}

export interface MercadoPagoGateway {
  /** Cria a preferência do Checkout Pro. O token é o da conta; nunca vai para log nem para erro. Falha é `IntegrationError`. */
  createPreference(
    accessToken: string,
    p: {
      orderId: string
      items: { id: string; title: string; quantity: number; unitPriceCents: number }[]
      payerEmail: string | null
      notificationUrl: string
      backUrl: string | null
      expiresAt: Date
    },
  ): Promise<{ preferenceId: string; checkoutUrl: string }>
  /** O pagamento como o Mercado Pago o tem agora: a única fonte da situação de um pagamento. */
  getPayment(accessToken: string, paymentId: string): Promise<MpPayment>
  /** Os pagamentos cuja `external_reference` é o pedido. */
  searchPaymentsByReference(accessToken: string, orderId: string): Promise<MpPayment[]>
}

/** As declarações do `id_token` do Google que o login lê. */
export type GoogleIdClaims = {
  iss: string
  aud: string
  sub: string
  exp: number
  iat: number
  email?: string
  email_verified?: boolean
  nonce?: string
  name?: string
}

export interface GoogleGateway {
  /** O endereço da tela de escolha de conta do Google (no modo falso, a tela de simulação do app). */
  authorizationEndpoint(): string
  /** Troca o código (com o `code_verifier` do PKCE) pelo `id_token`. A chave secreta nunca vai para log nem para erro. Falha é `IntegrationError`. */
  exchangeCode(i: {
    clientId: string
    clientSecret: string
    code: string
    codeVerifier: string
    redirectUri: string
  }): Promise<{ idToken: string; refreshToken: string | null; scope: string | null }>
  /** Um token de acesso novo a partir do de renovação. Token recusado (`invalid_grant`) é `IntegrationError('revoked')`. */
  refreshAccessToken(i: { clientId: string; clientSecret: string; refreshToken: string }): Promise<{ accessToken: string }>
  /** Cria uma agenda secundária no Google da pessoa e devolve o id dela. */
  createCalendar(i: { accessToken: string; summary: string; timeZone: string }): Promise<{ id: string }>
  /** Grava o evento na agenda dada (PUT pelo id; se não existe, cria com o mesmo id). Agenda que sumiu é `IntegrationError('calendar_gone')`. Repetir é inofensivo. */
  upsertEvent(i: { accessToken: string; calendarId: string; event: CalendarEventBody }): Promise<void>
  /** Apaga o evento da agenda dada; já apagado, inexistente ou agenda sumida conta como feito. */
  deleteEvent(i: { accessToken: string; calendarId: string; eventId: string }): Promise<void>
  /** Revoga o token no Google; falha é engolida (melhor esforço). */
  revokeToken(token: string): Promise<void>
  /** As chaves públicas do Google para conferir a assinatura do `id_token`. */
  keys(): JWTVerifyGetKey
}

/** A chave e o ambiente da conta Asaas da plataforma; cada chamada do gateway recebe os dois (o gateway não guarda estado). */
export type AsaasCreds = { apiKey: string; environment: 'SANDBOX' | 'PRODUCTION' }

/** Um pagamento (um mês) como o Asaas o devolve: valores em centavos, datas `YYYY-MM-DD` em texto. */
export type AsaasPayment = {
  id: string
  subscriptionId: string | null
  customerId: string
  status: string
  deleted: boolean
  valueCents: number
  netValueCents: number | null
  refundedCents: number
  dueDate: string
  originalDueDate: string | null
  billingType: AsaasBillingType
  invoiceUrl: string | null
  bankSlipUrl: string | null
  paidDate: string | null
  externalReference: string | null
}

/** A forma de cobrança do Asaas; `UNDEFINED` deixa o pagador escolher (Pix ou cartão) na fatura. */
export type AsaasBillingType = 'PIX' | 'BOLETO' | 'CREDIT_CARD' | 'UNDEFINED'

export type AsaasSubscription = {
  id: string
  customerId: string
  status: 'ACTIVE' | 'INACTIVE' | 'EXPIRED'
  deleted: boolean
  valueCents: number
  nextDueDate: string
  billingType: AsaasBillingType
  externalReference: string | null
}

/** Os eventos do webhook que assinamos: lista literal, sem curinga. */
export const ASAAS_WEBHOOK_EVENTS: readonly string[] = [
  'PAYMENT_CREATED',
  'PAYMENT_UPDATED',
  'PAYMENT_CONFIRMED',
  'PAYMENT_RECEIVED',
  'PAYMENT_OVERDUE',
  'PAYMENT_DELETED',
  'PAYMENT_RESTORED',
  'PAYMENT_REFUNDED',
  'PAYMENT_PARTIALLY_REFUNDED',
  'PAYMENT_REFUND_IN_PROGRESS',
  'PAYMENT_REFUND_DENIED',
  'PAYMENT_RECEIVED_IN_CASH_UNDONE',
  'PAYMENT_AWAITING_RISK_ANALYSIS',
  'PAYMENT_APPROVED_BY_RISK_ANALYSIS',
  'PAYMENT_REPROVED_BY_RISK_ANALYSIS',
  'PAYMENT_CHARGEBACK_REQUESTED',
  'PAYMENT_CHARGEBACK_DISPUTE',
  'PAYMENT_AWAITING_CHARGEBACK_REVERSAL',
  'PAYMENT_BANK_SLIP_VIEWED',
  'PAYMENT_CHECKOUT_VIEWED',
  'SUBSCRIPTION_CREATED',
  'SUBSCRIPTION_UPDATED',
  'SUBSCRIPTION_INACTIVATED',
  'SUBSCRIPTION_DELETED',
]

export interface AsaasGateway {
  /**
   * Nome da conta (só para exibir), se há chave PIX ativa e o id estável da conta (a carteira de `/wallets`; `null` se não deu
   * para ler). Chave recusada é `IntegrationError('revoked')`.
   */
  getAccount(c: AsaasCreds): Promise<{ accountName: string; pixKeyOk: boolean | null; accountId: string | null }>
  findCustomerByReference(c: AsaasCreds, ref: string): Promise<{ id: string } | null>
  createCustomer(
    c: AsaasCreds,
    i: { name: string; cpfCnpj: string; email: string | null; mobilePhone: string | null; externalReference: string; notificationDisabled: boolean },
  ): Promise<{ id: string }>
  /** POST: nunca é repetido; quem chama confere `findSubscriptionByReference` antes de tentar de novo. */
  createSubscription(
    c: AsaasCreds,
    i: {
      customerId: string
      billingType: AsaasBillingType
      cycle: 'MONTHLY' | 'YEARLY'
      valueCents: number
      nextDueDate: string
      description: string
      externalReference: string
      fineBp: number
      interestMonthBp: number
    },
  ): Promise<AsaasSubscription>
  findSubscriptionByReference(c: AsaasCreds, ref: string): Promise<AsaasSubscription | null>
  getSubscription(c: AsaasCreds, id: string): Promise<AsaasSubscription>
  listSubscriptionPayments(c: AsaasCreds, id: string): Promise<AsaasPayment[]>
  updateSubscription(c: AsaasCreds, id: string, i: { valueCents: number; updatePendingPayments: boolean }): Promise<void>
  /** Já excluída conta como feito. */
  deleteSubscription(c: AsaasCreds, id: string): Promise<void>
  getPayment(c: AsaasCreds, id: string): Promise<AsaasPayment>
  updatePayment(c: AsaasCreds, id: string, i: { dueDate?: string; valueCents?: number }): Promise<void>
  /** O PIX copia e cola do pagamento; `null` se o pagamento não tem PIX. */
  getPix(c: AsaasCreds, id: string): Promise<{ payload: string; expiresAt: string | null } | null>
  getIdentificationField(c: AsaasCreds, id: string): Promise<string | null>
  receiveInCash(c: AsaasCreds, id: string, i: { paymentDate: string; valueCents: number }): Promise<void>
  undoReceiveInCash(c: AsaasCreds, id: string): Promise<void>
  refundPayment(c: AsaasCreds, id: string): Promise<void>
  /** Já excluído conta como feito. */
  deletePayment(c: AsaasCreds, id: string): Promise<void>
  restorePayment(c: AsaasCreds, id: string): Promise<void>
  createWebhook(c: AsaasCreds, i: { url: string; email: string; authToken: string; events: readonly string[] }): Promise<{ id: string }>
  getWebhook(c: AsaasCreds, id: string): Promise<{ enabled: boolean; interrupted: boolean } | null>
  reactivateWebhook(c: AsaasCreds, id: string): Promise<void>
  deleteWebhook(c: AsaasCreds, id: string): Promise<void>
}

export type Integrations = {
  postalCodes: PostalCodeGateway
  frenet: FrenetGateway
  mercadoPago: MercadoPagoGateway
  google: GoogleGateway
  asaas: AsaasGateway
}

let override: Partial<Integrations> | null = null
let real: Integrations | null = null
let fake: Integrations | null = null

/** As integrações do modo atual; `setIntegrationsForTests` troca partes só em teste. */
export function integrations(): Integrations {
  const base =
    env.INTEGRATIONS_MODE === 'real'
      ? (real ??= { postalCodes: createViaCepGateway(), frenet: createFrenetGateway(), mercadoPago: createMercadoPagoGateway(), google: createGoogleGateway(), asaas: createAsaasGateway() })
      : (fake ??= { postalCodes: fakePostalCodes(), frenet: fakeFrenet(), mercadoPago: fakeMercadoPago(), google: fakeGoogleAuthority(), asaas: fakeAsaas() })
  return override === null ? base : { ...base, ...override }
}

/** Só para testes: troca as integrações indicadas (as outras seguem como estão); `null` desfaz. */
export function setIntegrationsForTests(i: Partial<Integrations> | null): void {
  override = i
}
