import 'server-only'
import QRCode from 'qrcode'
import { prisma } from '@/server/db/client'
import type { BillingMethod, BillingPayment, BillingSubscription } from '@/server/db/generated/client'
import { integrations, IntegrationError, type AsaasCreds } from '@/server/integrations'
import { dbDateToLocal, toInstant, todayIn } from '@/server/time'
import { readAsaasCreds } from '../asaas-secrets'
import { fineInterestText } from './messages'
import { daysOverdue, OPEN_STATUSES, PAID_STATUSES, payableBucket } from './status'
import { applyPayment } from './sync'

/*
 * Página pública de pagamento (spec 8): `/pagar/<token>`, sem sessão. O token (32 hex) é a única credencial; token malformado,
 * desconhecido, loja arquivada e loja sem assinatura ativa dão a mesma resposta (`indisponivel`), sem dizer que o link existiu.
 * Só sai daqui o que a página mostra: nome da loja, primeiro nome do dono, valores, datas e os códigos de pagamento. Nunca
 * e-mail, telefone, documento nem texto de erro do Asaas.
 */

const TZ = 'America/Sao_Paulo'
const TOKEN = /^[0-9a-f]{32}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const DEFAULT_WINDOW_DAYS = 10
const PAID_LOOKBACK_DAYS = 7
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

export type PublicPayment = {
  paymentId: string
  /** `dez/2026`. */
  month: string
  valueCents: number
  dueDate: string
  daysOverdue: number
  fineInterestText: string
  hasPix: boolean
  hasBoleto: boolean
  pixPayload: string | null
  pixQrSvg: string | null
  identificationField: string | null
  bankSlipUrl: string | null
  /** O Asaas não respondeu: a tela mostra os dados guardados e pede para tentar de novo. */
  unavailable: boolean
}

export type PublicPage =
  | { state: 'indisponivel' }
  | { state: 'em_dia'; businessName: string; nextDueDate: string | null; nextPaymentId: string | null }
  | { state: 'pago'; businessName: string; valueCents: number; paidDay: string }
  | { state: 'pagar'; businessName: string; ownerFirstName: string | null; main: PublicPayment; others: PublicPayment[] }

const INDISPONIVEL: PublicPage = { state: 'indisponivel' }

export function isPublicToken(token: string): boolean {
  return TOKEN.test(token)
}

function monthLabel(local: string): string {
  return `${MONTHS[Number(local.slice(5, 7)) - 1] ?? '???'}/${local.slice(0, 4)}`
}

function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0]
  return first === undefined || first === '' ? null : first
}

/** `expirationDate` do Asaas (`2026-12-20 23:59:59`, horário de Brasília) → instante; ilegível vale "já expirou". */
function parseExpiry(text: string | null, now: Date): Date | null {
  if (text === null) return null
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(text)
  if (m === null) return now
  try {
    return toInstant(m[1] as string, m[2] as string, TZ)
  } catch {
    return now
  }
}

const wantsPix = (m: BillingMethod): boolean => m === 'PIX' || m === 'PIX_BOLETO'
const wantsBoleto = (m: BillingMethod): boolean => m === 'BOLETO' || m === 'PIX_BOLETO'

/** Um mês sem buscar nada no Asaas (a lista "outros meses" só precisa de valor e data). */
function summary(row: BillingPayment, sub: BillingSubscription, today: string): PublicPayment {
  const due = dbDateToLocal(row.dueDate)
  return {
    paymentId: row.id,
    month: monthLabel(due),
    valueCents: row.valueCents,
    dueDate: due,
    daysOverdue: daysOverdue(due, today),
    fineInterestText: fineInterestText(sub.fineBp, sub.interestMonthBp),
    hasPix: false,
    hasBoleto: false,
    pixPayload: null,
    pixQrSvg: null,
    identificationField: null,
    bankSlipUrl: null,
    unavailable: false,
  }
}

/** O mês em destaque: usa o PIX e a linha digitável guardados e busca no Asaas o que faltar ou expirou. */
async function detailed(row: BillingPayment, sub: BillingSubscription, today: string, creds: AsaasCreds | null, now: Date): Promise<PublicPayment> {
  const base = summary(row, sub, today)
  const pix = wantsPix(sub.method)
  const boleto = wantsBoleto(sub.method)
  let unavailable = false
  let pixPayload = row.pixPayload
  let pixExpiresAt = row.pixExpiresAt
  let field = row.identificationField

  const pixValid = pixPayload !== null && (pixExpiresAt === null || pixExpiresAt > now)
  let pixAsked = false
  if (pix && !pixValid) {
    pixPayload = null
    if (creds === null) unavailable = true
    else {
      try {
        const got = await integrations().asaas.getPix(creds, row.asaasPaymentId)
        pixAsked = true
        if (got !== null) {
          pixPayload = got.payload
          pixExpiresAt = parseExpiry(got.expiresAt, now)
        }
      } catch (err) {
        if (!(err instanceof IntegrationError)) throw err
        unavailable = true
      }
    }
  }
  let fieldAsked = false
  if (boleto && field === null) {
    if (creds === null) unavailable = true
    else {
      try {
        field = await integrations().asaas.getIdentificationField(creds, row.asaasPaymentId)
        fieldAsked = true
      } catch (err) {
        if (!(err instanceof IntegrationError)) throw err
        unavailable = true
      }
    }
  }
  if ((pixAsked && pixPayload !== null) || (fieldAsked && field !== null)) {
    // Guarda só se o mês não mudou de valor nem de vencimento enquanto buscávamos (a sincronização apaga esses campos ao mudar).
    await prisma.billingPayment.updateMany({
      where: { id: row.id, valueCents: row.valueCents, dueDate: row.dueDate },
      data: { pixPayload, pixExpiresAt, identificationField: field },
    })
  }
  return {
    ...base,
    hasPix: pix && (pixPayload !== null || unavailable),
    hasBoleto: boleto && (field !== null || row.bankSlipUrl !== null || unavailable),
    pixPayload,
    pixQrSvg: pixPayload === null ? null : await QRCode.toString(pixPayload, { type: 'svg', margin: 1 }),
    identificationField: field,
    bankSlipUrl: boleto ? row.bankSlipUrl : null,
    unavailable,
  }
}

type Loaded = {
  businessName: string
  ownerFirstName: string | null
  sub: BillingSubscription
  open: BillingPayment[]
  recentPaid: BillingPayment | null
  windowDays: number
}

async function load(token: string, now: Date): Promise<Loaded | null> {
  if (!isPublicToken(token)) return null
  const customer = await prisma.billingCustomer.findUnique({
    where: { publicToken: token },
    select: {
      businessId: true,
      business: {
        select: {
          name: true,
          status: true,
          memberships: { where: { role: 'OWNER', active: true }, orderBy: { createdAt: 'asc' }, take: 1, select: { user: { select: { name: true } } } },
        },
      },
    },
  })
  if (customer === null || customer.business.status === 'ARCHIVED') return null
  const sub = await prisma.billingSubscription.findFirst({ where: { businessId: customer.businessId, status: 'ACTIVE' } })
  if (sub === null) return null
  const [open, paid, settings] = await Promise.all([
    prisma.billingPayment.findMany({ where: { subscriptionId: sub.id, status: { in: [...OPEN_STATUSES] } }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] }),
    prisma.billingPayment.findFirst({
      where: { subscriptionId: sub.id, status: { in: [...PAID_STATUSES] }, paidAt: { gte: new Date(now.getTime() - PAID_LOOKBACK_DAYS * 86_400_000) } },
      orderBy: [{ paidAt: 'desc' }, { id: 'asc' }],
    }),
    prisma.billingSettings.findUnique({ where: { id: 1 }, select: { payableWindowDays: true } }),
  ])
  return {
    businessName: customer.business.name,
    ownerFirstName: firstName(customer.business.memberships[0]?.user.name),
    sub,
    open,
    recentPaid: paid,
    windowDays: settings?.payableWindowDays ?? DEFAULT_WINDOW_DAYS,
  }
}

/**
 * A página do link. `focus.paymentId` escolhe um mês em aberto para pagar já (a mensalidade seguinte, adiantada); sem ele vale a
 * regra do mês a pagar (spec 6.9). Não grava `viewedAt`: quem abre a prévia do link não conta como quem viu.
 */
export async function resolvePublicPage(token: string, now: Date, focus: { paymentId?: string } = {}): Promise<PublicPage> {
  const data = await load(token, now)
  if (data === null) return INDISPONIVEL
  const today = todayIn(TZ, now)
  const payable = data.open.filter((p) => payableBucket(dbDateToLocal(p.dueDate), today, data.windowDays) === 'payable')
  const upcoming = data.open.filter((p) => !payable.includes(p))

  const chosen = focus.paymentId !== undefined && UUID.test(focus.paymentId) ? data.open.find((p) => p.id === focus.paymentId) : undefined
  const main = chosen ?? payable[0]
  if (main !== undefined) {
    const creds = await readAsaasCreds()
    const others = chosen === undefined ? payable.slice(1) : []
    return {
      state: 'pagar',
      businessName: data.businessName,
      ownerFirstName: data.ownerFirstName,
      main: await detailed(main, data.sub, today, creds, now),
      others: others.map((p) => summary(p, data.sub, today)),
    }
  }
  if (data.recentPaid !== null && data.recentPaid.paidAt !== null) {
    return { state: 'pago', businessName: data.businessName, valueCents: data.recentPaid.valueCents, paidDay: todayIn(TZ, data.recentPaid.paidAt) }
  }
  const next = upcoming[0]
  return { state: 'em_dia', businessName: data.businessName, nextDueDate: next ? dbDateToLocal(next.dueDate) : null, nextPaymentId: next?.id ?? null }
}

/** O cliente revelou o PIX ou abriu o boleto: registra a primeira visualização do mês (só mês do token e em aberto). */
export async function recordPublicView(token: string, paymentId: string, now: Date): Promise<void> {
  if (!isPublicToken(token) || !UUID.test(paymentId)) return
  await prisma.billingPayment.updateMany({
    where: {
      id: paymentId,
      viewedAt: null,
      status: { in: [...OPEN_STATUSES] },
      business: { billingCustomer: { publicToken: token }, status: { not: 'ARCHIVED' } },
    },
    data: { viewedAt: now },
  })
}

/** "Já paguei": lê o mês em destaque no Asaas, aplica e devolve a página atualizada. Falha do Asaas mantém a página como está. */
export async function checkPublicPayment(token: string, now: Date): Promise<PublicPage> {
  const page = await resolvePublicPage(token, now)
  if (page.state !== 'pagar') return page
  const row = await prisma.billingPayment.findUnique({ where: { id: page.main.paymentId }, select: { asaasPaymentId: true } })
  const creds = await readAsaasCreds()
  if (row === null || creds === null) return page
  try {
    await applyPayment(row.asaasPaymentId, { creds, eventType: null, clock: () => now })
  } catch (err) {
    if (!(err instanceof IntegrationError)) throw err
    return page
  }
  return resolvePublicPage(token, now)
}
