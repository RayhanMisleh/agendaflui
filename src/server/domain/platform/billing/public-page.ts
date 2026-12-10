import 'server-only'
import QRCode from 'qrcode'
import { prisma } from '@/server/db/client'
import type { BillingPayment, BillingSubscription } from '@/server/db/generated/client'
import { integrations, IntegrationError, type AsaasCreds } from '@/server/integrations'
import { addMinutes, dbDateToLocal, todayIn } from '@/server/time'
import { readAsaasCreds } from '../asaas-secrets'
import { acceptsBoleto, acceptsCard, acceptsPix } from './methods'
import { fineInterestText } from './money'
import { parsePixExpiry } from './pix-expiry'
import { daysOverdue, OPEN_STATUSES, PAID_STATUSES, payableBucket } from './status'
import { applyPayment } from './sync'
import { trialView } from './trial-dates'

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
  /** Cobrança anual: a tela diz "Anuidade" em vez de "Mensalidade". */
  yearly: boolean
  hasPix: boolean
  hasBoleto: boolean
  /** O cartão se paga na fatura do Asaas (`cardUrl`); nunca recebemos dado de cartão. */
  hasCard: boolean
  cardUrl: string | null
  pixPayload: string | null
  pixQrSvg: string | null
  identificationField: string | null
  bankSlipUrl: string | null
  /** O Asaas não respondeu: a tela mostra os dados guardados e pede para tentar de novo. */
  unavailable: boolean
}

/** A loja ainda está no teste grátis. `firstDueDate`: o primeiro vencimento, enquanto nada foi pago. */
export type PublicTrial = { lastFreeDay: string; firstDueDate: string | null }

export type PublicPage =
  | { state: 'indisponivel' }
  | { state: 'em_dia'; businessName: string; nextDueDate: string | null; nextPaymentId: string | null; trial: PublicTrial | null }
  | { state: 'pago'; businessName: string; valueCents: number; paidDay: string }
  /** O mês em destaque está em análise de risco (cartão): sem QR nem botões de pagamento, só a conferência. */
  | { state: 'em_analise'; businessName: string; paymentId: string; month: string; valueCents: number; yearly: boolean }
  | { state: 'pagar'; businessName: string; ownerFirstName: string | null; main: PublicPayment; others: PublicPayment[]; trial: PublicTrial | null }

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

/**
 * Resposta "sem código" (nulo, sem erro) do Asaas por mês, guardada só neste processo por 5 minutos para não perguntar de novo a
 * cada leitura. Melhor esforço: reinício ou outra instância perguntam de novo, o que é inofensivo.
 */
const NO_CODE_MINUTES = 5
const NO_CODE_MAX = 2000
const noCode = new Map<string, number>()

function noCodeFresh(key: string, now: Date): boolean {
  const until = noCode.get(key)
  if (until === undefined) return false
  if (until > now.getTime()) return true
  noCode.delete(key)
  return false
}

function noCodeMark(key: string, now: Date): void {
  if (noCode.size >= NO_CODE_MAX) {
    for (const [k, until] of noCode) if (until <= now.getTime()) noCode.delete(k)
    if (noCode.size >= NO_CODE_MAX) return
  }
  noCode.set(key, addMinutes(now, NO_CODE_MINUTES).getTime())
}

/** Um mês sem buscar nada no Asaas (a lista "outros meses" só precisa de valor e data). */
function summary(row: BillingPayment, sub: BillingSubscription, today: string): PublicPayment {
  const due = dbDateToLocal(row.dueDate)
  return {
    paymentId: row.id,
    month: monthLabel(dbDateToLocal(row.originalDueDate)),
    valueCents: row.valueCents,
    dueDate: due,
    daysOverdue: daysOverdue(due, today),
    fineInterestText: fineInterestText(sub.fineBp, sub.interestMonthBp),
    yearly: sub.cycle === 'YEARLY',
    hasPix: false,
    hasBoleto: false,
    hasCard: false,
    cardUrl: null,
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
  const pix = acceptsPix(sub.method)
  const boleto = acceptsBoleto(sub.method)
  let unavailable = false
  // Cartão sem fatura gravada: relê o mês no Asaas (a fatura costuma chegar depois); sem ela, a tela pede para tentar de novo.
  let invoiceUrl = row.invoiceUrl
  if (acceptsCard(sub.method) && invoiceUrl === null && creds !== null) {
    try {
      await applyPayment(row.asaasPaymentId, { creds, eventType: null, clock: () => now })
      invoiceUrl = (await prisma.billingPayment.findUnique({ where: { id: row.id }, select: { invoiceUrl: true } }))?.invoiceUrl ?? null
    } catch (err) {
      if (!(err instanceof IntegrationError)) throw err
      unavailable = true
    }
  }
  const card = acceptsCard(sub.method) && invoiceUrl !== null
  let pixPayload = row.pixPayload
  let pixExpiresAt = row.pixExpiresAt
  let field = row.identificationField

  const pixValid = pixPayload !== null && pixExpiresAt !== null && pixExpiresAt > now
  let pixAsked = false
  const pixKey = `pix:${row.id}`
  if (pix && !pixValid) {
    pixPayload = null
    if (creds === null) unavailable = true
    else if (!noCodeFresh(pixKey, now)) {
      try {
        const got = await integrations().asaas.getPix(creds, row.asaasPaymentId)
        pixAsked = true
        if (got !== null) {
          pixPayload = got.payload
          pixExpiresAt = parsePixExpiry(got.expiresAt, now)
          noCode.delete(pixKey)
        } else noCodeMark(pixKey, now)
      } catch (err) {
        if (!(err instanceof IntegrationError)) throw err
        unavailable = true
      }
    }
  }
  let fieldAsked = false
  const fieldKey = `field:${row.id}`
  if (boleto && field === null) {
    if (creds === null) unavailable = true
    else if (!noCodeFresh(fieldKey, now)) {
      try {
        field = await integrations().asaas.getIdentificationField(creds, row.asaasPaymentId)
        fieldAsked = true
        if (field === null) noCodeMark(fieldKey, now)
        else noCode.delete(fieldKey)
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
  // Um método sem código só some quando outro está pronto (conta sem chave PIX: só o boleto ou o cartão); senão a tela pede para tentar de novo.
  const pixReady = pix && pixPayload !== null
  const boletoReady = boleto && (field !== null || row.bankSlipUrl !== null)
  return {
    ...base,
    hasPix: pix && (pixReady || unavailable || !(boletoReady || card)),
    hasBoleto: boleto && (boletoReady || unavailable || !(pixReady || card)),
    hasCard: card,
    cardUrl: card ? invoiceUrl : null,
    pixPayload,
    pixQrSvg: pixPayload === null ? null : await QRCode.toString(pixPayload, { type: 'svg', margin: 1 }),
    identificationField: field,
    bankSlipUrl: boleto ? row.bankSlipUrl : null,
    // Só cartão e a fatura ainda não chegou: a tela pede para tentar de novo.
    unavailable: unavailable || (acceptsCard(sub.method) && !card && !pix && !boleto),
  }
}

type Loaded = {
  businessName: string
  ownerFirstName: string | null
  sub: BillingSubscription
  open: BillingPayment[]
  recentPaid: BillingPayment | null
  windowDays: number
  trial: PublicTrial | null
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
          trialEndsOn: true,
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
      where: { subscriptionId: sub.id, status: { in: [...PAID_STATUSES] }, paidAt: { gte: addMinutes(now, -PAID_LOOKBACK_DAYS * 24 * 60) } },
      orderBy: [{ paidAt: 'desc' }, { id: 'asc' }],
    }),
    prisma.billingSettings.findUnique({ where: { id: 1 }, select: { payableWindowDays: true } }),
  ])
  const endsOn = customer.business.trialEndsOn
  const trial = endsOn === null ? null : trialView(dbDateToLocal(endsOn), todayIn(TZ, now))
  const anyPaid = trial?.state === 'active' && (await prisma.billingPayment.count({ where: { subscriptionId: sub.id, status: { in: [...PAID_STATUSES] } } })) > 0
  return {
    businessName: customer.business.name,
    ownerFirstName: firstName(customer.business.memberships[0]?.user.name),
    sub,
    open,
    recentPaid: paid,
    windowDays: settings?.payableWindowDays ?? DEFAULT_WINDOW_DAYS,
    trial: trial?.state === 'active' ? { lastFreeDay: trial.lastFreeDay, firstDueDate: anyPaid || open[0] === undefined ? null : dbDateToLocal(open[0].dueDate) } : null,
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
  if (main?.status === 'IN_ANALYSIS') {
    const p = summary(main, data.sub, today)
    return { state: 'em_analise', businessName: data.businessName, paymentId: p.paymentId, month: p.month, valueCents: p.valueCents, yearly: p.yearly }
  }
  if (main !== undefined) {
    const creds = await readAsaasCreds()
    const others = chosen === undefined ? payable.slice(1) : []
    return {
      state: 'pagar',
      businessName: data.businessName,
      ownerFirstName: data.ownerFirstName,
      main: await detailed(main, data.sub, today, creds, now),
      others: others.map((p) => summary(p, data.sub, today)),
      trial: data.trial,
    }
  }
  if (data.recentPaid !== null && data.recentPaid.paidAt !== null) {
    return { state: 'pago', businessName: data.businessName, valueCents: data.recentPaid.valueCents, paidDay: todayIn(TZ, data.recentPaid.paidAt) }
  }
  const next = upcoming[0]
  return { state: 'em_dia', businessName: data.businessName, nextDueDate: next ? dbDateToLocal(next.dueDate) : null, nextPaymentId: next?.id ?? null, trial: data.trial }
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

/**
 * "Já paguei": lê o mês em destaque no Asaas, aplica e devolve a página atualizada. `focus.paymentId` é o mês que a tela mostra
 * (pode ser o adiantado): só vale se for um mês em aberto deste token (`resolvePublicPage` confere); o foco continua enquanto
 * o mês seguir em aberto. Falha do Asaas mantém a página como está.
 */
export async function checkPublicPayment(token: string, now: Date, focus: { paymentId?: string } = {}): Promise<PublicPage> {
  const page = await resolvePublicPage(token, now, focus)
  if (page.state !== 'pagar' && page.state !== 'em_analise') return page
  const row = await prisma.billingPayment.findUnique({ where: { id: page.state === 'pagar' ? page.main.paymentId : page.paymentId }, select: { asaasPaymentId: true } })
  const creds = await readAsaasCreds()
  if (row === null || creds === null) return page
  try {
    await applyPayment(row.asaasPaymentId, { creds, eventType: null, clock: () => now })
  } catch (err) {
    if (!(err instanceof IntegrationError)) throw err
    return page
  }
  return resolvePublicPage(token, now, focus)
}
