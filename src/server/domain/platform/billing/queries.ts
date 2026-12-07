import 'server-only'
import type { Actor } from '@/server/auth/actor'
import { assertPlatformAdmin } from '@/server/auth/platform-actor'
import { areaLink } from '@/server/area-links'
import { prisma } from '@/server/db/client'
import type {
  BillingMethod,
  BillingPaymentStatus,
  BillingReminderStep,
  BillingSubscriptionStatus,
  BusinessStatus,
  Prisma,
} from '@/server/db/generated/client'
import { DomainError, z } from '@/server/domain/errors'
import { formatBrl } from '@/server/notifications/render'
import { addDays, addMinutes, daysBetween, dbDateToLocal, isLocalDate, localMonthRange, localDayRange, localToDbDate, todayIn } from '@/server/time'
import { fineInterestText, renderMessage, whatsappUrl } from './messages'
import { allowedPaymentActions, type PaymentAction } from './payment-actions'
import { dueReminder, upcomingReminders } from './reminders'
import { daysOverdue, effectiveStatus, OPEN_STATUSES, PAID_STATUSES, payableBucket, payableHorizonDays } from './status'
import { reminderSteps } from './sync'

/*
 * Consultas do painel de cobrança (spec 7, 8 e 9): números, lista de meses, fila "Para cobrar hoje", avaliação de suspensão
 * e a aba da loja. Só leitura, só para o admin da plataforma. Lojas arquivadas ficam de fora de tudo, exceto da aba da própria
 * loja. Dia, mês e vencido efetivo sempre pelo dia de São Paulo, vindo de `now`.
 */

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

const TZ = 'America/Sao_Paulo'
const PAGE_SIZE = 40
const PAID_REMINDER_LOOKBACK_DAYS = 8
const DEFAULT_WINDOW_DAYS = 10
const DEFAULT_REVIEW_DAYS = 10
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const UUID = z.uuid()
const NO_LINK = '(link indisponível)'

const NOT_ARCHIVED = { status: { not: 'ARCHIVED' } } satisfies Prisma.BusinessWhereInput
const OWNER_SELECT = {
  where: { role: 'OWNER', active: true },
  orderBy: { createdAt: 'asc' },
  take: 1,
  select: { user: { select: { name: true, email: true, phone: true } } },
} satisfies Prisma.Business$membershipsArgs

const STEP_LABELS: Record<BillingReminderStep, string> = {
  BEFORE: 'lembrete antes',
  DUE_TODAY: 'vence hoje',
  OVERDUE_1: 'venceu',
  OVERDUE_2: 'segundo aviso',
  OVERDUE_3: 'último aviso',
  PAID: 'agradecimento',
}

/** `2027-01-10` → `jan/2027`. */
function monthLabel(local: string): string {
  return `${MONTHS[Number(local.slice(5, 7)) - 1] ?? '???'}/${local.slice(0, 4)}`
}

/** `2027-01-10` → `10/01/2027`. */
function brDate(local: string): string {
  return `${local.slice(8, 10)}/${local.slice(5, 7)}/${local.slice(0, 4)}`
}

function monthBounds(today: string): { first: string; last: string } {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  const nextFirst = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  return { first: `${today.slice(0, 7)}-01`, last: addDays(nextFirst, -1) }
}

const db = localToDbDate

/** Pago no mês: `paidAt` no mês de São Paulo, ou, sem `paidAt`, o vencimento no mês (`coalesce(paidAt, dueDate)`). */
function paidInMonth(today: string): Prisma.BillingPaymentWhereInput {
  const { first, last } = monthBounds(today)
  const range = localMonthRange(today, TZ)
  return {
    status: { in: [...PAID_STATUSES] },
    OR: [{ paidAt: { gte: range.start, lt: range.end } }, { paidAt: null, dueDate: { gte: db(first), lte: db(last) } }],
  }
}

const openWhere = (extra: Prisma.BillingPaymentWhereInput = {}): Prisma.BillingPaymentWhereInput => ({ status: { in: [...OPEN_STATUSES] }, ...extra })

async function settingsOf(): Promise<{ windowDays: number; reviewDays: number; steps: ReturnType<typeof reminderSteps> }> {
  const s = await prisma.billingSettings.findUnique({ where: { id: 1 }, select: { payableWindowDays: true, suspensionReviewDays: true, reminderSteps: true } })
  return { windowDays: s?.payableWindowDays ?? DEFAULT_WINDOW_DAYS, reviewDays: s?.suspensionReviewDays ?? DEFAULT_REVIEW_DAYS, steps: reminderSteps(s?.reminderSteps) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Números

export type BillingKpis = {
  toReceiveMonthCents: number
  receivedMonthCents: number
  overdueCents: number
  mrrCents: number
  /** Percentual (0 a 100, uma casa); `null` sem nada vencido nem recebido. */
  delinquencyPct: number | null
  next7DaysCents: number
}

const inStore = (where: Prisma.BillingPaymentWhereInput): Prisma.BillingPaymentWhereInput => ({ ...where, business: NOT_ARCHIVED })

async function sumPayments(where: Prisma.BillingPaymentWhereInput): Promise<number> {
  return (await prisma.billingPayment.aggregate({ where: inStore(where), _sum: { valueCents: true } }))._sum.valueCents ?? 0
}

export async function billingKpis(actor: PlatformAdminActor, now: Date): Promise<BillingKpis> {
  assertPlatformAdmin(actor)
  const today = todayIn(TZ, now)
  const { last } = monthBounds(today)
  const [toReceiveMonthCents, receivedMonthCents, overdueCents, next7DaysCents, mrr] = await Promise.all([
    sumPayments(openWhere({ dueDate: { gte: db(today), lte: db(last) } })),
    sumPayments(paidInMonth(today)),
    sumPayments(openWhere({ dueDate: { lt: db(today) } })),
    sumPayments(openWhere({ dueDate: { gte: db(today), lte: db(addDays(today, 7)) } })),
    prisma.billingSubscription.aggregate({ where: { status: 'ACTIVE', business: NOT_ARCHIVED }, _sum: { valueCents: true } }),
  ])
  const base = overdueCents + receivedMonthCents
  return {
    toReceiveMonthCents,
    receivedMonthCents,
    overdueCents,
    mrrCents: mrr._sum.valueCents ?? 0,
    delinquencyPct: base === 0 ? null : Math.round((overdueCents / base) * 1000) / 10,
    next7DaysCents,
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Lista de meses

export type PaymentRow = {
  paymentId: string
  businessId: string
  businessName: string
  ownerName: string | null
  month: string
  valueCents: number
  dueDate: string
  status: BillingPaymentStatus
  paidAt: Date | null
  lastReminder: { step: BillingReminderStep; at: Date } | null
  method: BillingMethod | null
}

export type PaymentFilter = {
  tab: 'all' | 'payable' | 'overdue' | 'paid'
  search?: string
  status?: BillingPaymentStatus
  method?: BillingMethod
  dueFrom?: string
  dueTo?: string
  kpi?: 'toReceive' | 'received' | 'overdue' | 'next7'
}

const invalidCursor = (): DomainError => new DomainError('validation', 'Cursor inválido.')

export function encodePaymentCursor(dueDate: string, id: string): string {
  return Buffer.from(`${dueDate}|${id}`, 'utf8').toString('base64url')
}

export function decodePaymentCursor(cursor: string): { dueDate: string; id: string } {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) throw invalidCursor()
  const [dueDate, id, extra] = Buffer.from(cursor, 'base64url').toString('utf8').split('|')
  if (extra !== undefined || dueDate === undefined || id === undefined || !isLocalDate(dueDate) || !UUID.safeParse(id).success) throw invalidCursor()
  return { dueDate, id }
}

const ROW_INCLUDE = {
  business: { select: { name: true, memberships: OWNER_SELECT } },
  reminders: { where: { status: 'SENT' }, orderBy: { createdAt: 'desc' }, take: 1, select: { step: true, createdAt: true } },
} satisfies Prisma.BillingPaymentInclude

type RowSource = Prisma.BillingPaymentGetPayload<{ include: typeof ROW_INCLUDE }>

function toRow(p: RowSource, today: string): PaymentRow {
  const dueDate = dbDateToLocal(p.dueDate)
  const last = p.reminders[0]
  return {
    paymentId: p.id,
    businessId: p.businessId,
    businessName: p.business.name,
    ownerName: p.business.memberships[0]?.user.name ?? null,
    month: monthLabel(dbDateToLocal(p.originalDueDate)),
    valueCents: p.valueCents,
    dueDate,
    status: effectiveStatus(p.status, dueDate, today),
    paidAt: p.paidAt,
    lastReminder: last === undefined ? null : { step: last.step, at: last.createdAt },
    method: p.billingType,
  }
}

function dateFilter(value: string | undefined, field: string): string | undefined {
  if (value === undefined || value === '') return undefined
  if (!isLocalDate(value)) throw new DomainError('validation', 'Confira os filtros informados.', { fields: { [field]: 'Informe uma data válida.' } })
  return value
}

function listWhere(f: PaymentFilter, today: string, windowDays: number): Prisma.BillingPaymentWhereInput {
  const and: Prisma.BillingPaymentWhereInput[] = []
  switch (f.tab) {
    case 'payable':
      and.push(openWhere({ dueDate: { lte: db(addDays(today, windowDays)) } }))
      break
    case 'overdue':
      and.push(openWhere({ dueDate: { lt: db(today) } }))
      break
    case 'paid':
      and.push({ status: { in: [...PAID_STATUSES] } })
      break
    case 'all':
      break
  }
  const { last } = monthBounds(today)
  switch (f.kpi) {
    case 'toReceive':
      and.push(openWhere({ dueDate: { gte: db(today), lte: db(last) } }))
      break
    case 'received':
      and.push(paidInMonth(today))
      break
    case 'overdue':
      and.push(openWhere({ dueDate: { lt: db(today) } }))
      break
    case 'next7':
      and.push(openWhere({ dueDate: { gte: db(today), lte: db(addDays(today, 7)) } }))
      break
    case undefined:
      break
  }
  if (f.status !== undefined) {
    if (f.status === 'OVERDUE') and.push({ OR: [{ status: 'OVERDUE' }, { status: 'PENDING', dueDate: { lt: db(today) } }] })
    else if (f.status === 'PENDING') and.push({ status: 'PENDING', dueDate: { gte: db(today) } })
    else and.push({ status: f.status })
  }
  // A forma é a da mensalidade: o mês só guarda PIX ou BOLETO, e `PIX_BOLETO` não existe no pagamento.
  if (f.method !== undefined) and.push({ subscription: { method: f.method } })
  const from = dateFilter(f.dueFrom, 'dueFrom')
  const to = dateFilter(f.dueTo, 'dueTo')
  if (from !== undefined) and.push({ dueDate: { gte: db(from) } })
  if (to !== undefined) and.push({ dueDate: { lte: db(to) } })
  const search = f.search?.trim()
  if (search) {
    const has = { contains: search, mode: 'insensitive' } as const
    and.push({
      business: {
        OR: [
          { name: has },
          { memberships: { some: { role: 'OWNER', active: true, user: { OR: [{ name: has }, { email: has }] } } } },
        ],
      },
    })
  }
  return { business: NOT_ARCHIVED, AND: and }
}

/** Uma página de meses (40), do vencimento mais novo para o mais antigo. */
export async function listPayments(
  actor: PlatformAdminActor,
  f: PaymentFilter,
  cursor: string | null,
  now: Date,
): Promise<{ rows: PaymentRow[]; nextCursor: string | null }> {
  assertPlatformAdmin(actor)
  const today = todayIn(TZ, now)
  const { windowDays } = await settingsOf()
  const where = listWhere(f, today, windowDays)
  const after = cursor === null ? null : decodePaymentCursor(cursor)
  const found = await prisma.billingPayment.findMany({
    where: after === null ? where : { AND: [where, { OR: [{ dueDate: { lt: db(after.dueDate) } }, { dueDate: db(after.dueDate), id: { lt: after.id } }] }] },
    orderBy: [{ dueDate: 'desc' }, { id: 'desc' }],
    take: PAGE_SIZE + 1,
    include: ROW_INCLUDE,
  })
  const page = found.slice(0, PAGE_SIZE)
  const last = page[page.length - 1]
  return {
    rows: page.map((p) => toRow(p, today)),
    nextCursor: found.length > PAGE_SIZE && last !== undefined ? encodePaymentCursor(dbDateToLocal(last.dueDate), last.id) : null,
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Fila "Para cobrar hoje"

export type QueueRow = {
  paymentId: string
  businessId: string
  businessName: string
  ownerFirstName: string
  phone: string | null
  whatsappUrl: string | null
  whatsappDisabledReason: string | null
  month: string
  valueCents: number
  dueDate: string
  daysOverdue: number
  step: BillingReminderStep
  message: string
}

function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0]
  return first === undefined || first === '' ? null : first
}

/**
 * Uma linha por loja: a etapa devida do mês a pagar mais antigo (a "de pagamento" só quando a loja não tem mês a pagar e
 * pagou nos últimos 7 dias). Sem arquivadas, sem avisos pausados, sem assinatura cancelada.
 */
export async function reminderQueue(actor: PlatformAdminActor, now: Date): Promise<QueueRow[]> {
  assertPlatformAdmin(actor)
  const today = todayIn(TZ, now)
  const { windowDays, steps } = await settingsOf()
  // Carrega até onde a janela ou a etapa "antes" (a que olha mais longe) alcança; "a pagar" na lista segue só a janela.
  const horizon = db(addDays(today, payableHorizonDays(windowDays, steps)))
  const subscriptions = await prisma.billingSubscription.findMany({
    where: { status: 'ACTIVE', remindersPaused: false, business: NOT_ARCHIVED },
    select: {
      fineBp: true,
      interestMonthBp: true,
      business: { select: { id: true, name: true, phone: true, memberships: OWNER_SELECT, billingCustomer: { select: { publicToken: true } } } },
      payments: {
        where: {
          OR: [
            { status: { in: [...OPEN_STATUSES] }, dueDate: { lte: horizon } },
            { status: { in: [...PAID_STATUSES] }, paidAt: { gte: addMinutes(now, -PAID_REMINDER_LOOKBACK_DAYS * 24 * 60) } },
          ],
        },
        include: { reminders: { select: { step: true } } },
      },
    },
  })
  const rows: QueueRow[] = []
  for (const sub of subscriptions) {
    const open = sub.payments.filter((p) => OPEN_STATUSES.includes(p.status)).sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
    const paid = sub.payments.filter((p) => PAID_STATUSES.includes(p.status)).sort((a, b) => (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0))
    const candidates = open.length > 0 ? open.slice(0, 1) : paid
    for (const p of candidates) {
      const dueDate = dbDateToLocal(p.dueDate)
      const due = dueReminder({
        steps,
        dueDate,
        createdDay: todayIn(TZ, p.createdAt),
        today,
        status: p.status,
        paidDay: p.paidAt === null ? null : todayIn(TZ, p.paidAt),
        done: p.reminders.map((r) => r.step),
      })
      if (due === null) continue
      const token = sub.business.billingCustomer?.publicToken
      const owner = sub.business.memberships[0]?.user
      const nome = firstName(owner?.name) ?? sub.business.name
      const text = steps.find((s) => s.step === due.step)?.text ?? ''
      const late = daysOverdue(dueDate, today)
      const message = renderMessage(text, {
        nome,
        loja: sub.business.name,
        valor: formatBrl(p.valueCents),
        vencimento: brDate(dueDate),
        mes: monthLabel(dbDateToLocal(p.originalDueDate)),
        link: token === undefined ? NO_LINK : areaLink('app', `/pagar/${token}`),
        dias_atraso: String(late),
        multa_juros: fineInterestText(sub.fineBp, sub.interestMonthBp),
        valor_pago: formatBrl(p.valueCents),
      })
      const phone = owner?.phone?.trim() ? owner.phone : sub.business.phone
      const url = token === undefined ? null : whatsappUrl(phone, message)
      rows.push({
        paymentId: p.id,
        businessId: sub.business.id,
        businessName: sub.business.name,
        ownerFirstName: nome,
        phone,
        whatsappUrl: url,
        whatsappDisabledReason:
          url !== null
            ? null
            : token === undefined
              ? 'Esta conta ainda não tem link de pagamento.'
              : phone === null || phone.trim() === ''
                ? 'Esta conta não tem telefone cadastrado.'
                : 'O telefone cadastrado parece inválido.',
        month: monthLabel(dbDateToLocal(p.originalDueDate)),
        valueCents: p.valueCents,
        dueDate,
        daysOverdue: late,
        step: due.step,
        message,
      })
      break
    }
  }
  return rows.sort((a, b) => b.daysOverdue - a.daysOverdue || a.businessName.localeCompare(b.businessName, 'pt-BR'))
}

// ---------------------------------------------------------------------------------------------------------------------
// Avaliar suspensão

export type SuspensionReview = {
  overdue: { businessId: string; businessName: string; overdueCents: number; daysOverdue: number; lastReminder: { step: BillingReminderStep; at: Date } | null }[]
  paidSuspended: { businessId: string; businessName: string }[]
}

/** Lojas ativas com vencido há `suspensionReviewDays` ou mais; e lojas suspensas sem nada vencido ("pagou, pode reativar"). */
export async function suspensionReview(actor: PlatformAdminActor, now: Date): Promise<SuspensionReview> {
  assertPlatformAdmin(actor)
  const today = todayIn(TZ, now)
  const { reviewDays } = await settingsOf()
  const overdueWhere = openWhere({ dueDate: { lt: db(today) } })
  const [active, suspended] = await Promise.all([
    prisma.business.findMany({
      where: { status: 'ACTIVE', billingPayments: { some: overdueWhere } },
      select: {
        id: true,
        name: true,
        billingPayments: {
          where: overdueWhere,
          select: { valueCents: true, dueDate: true, reminders: { where: { status: 'SENT' }, orderBy: { createdAt: 'desc' }, take: 1, select: { step: true, createdAt: true } } },
        },
      },
    }),
    prisma.business.findMany({
      where: { status: 'SUSPENDED', billingSubscriptions: { some: { status: 'ACTIVE' } }, billingPayments: { none: overdueWhere } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ])
  const overdue = active
    .map((b) => {
      const oldest = b.billingPayments.reduce((min, p) => (p.dueDate < min ? p.dueDate : min), b.billingPayments[0]?.dueDate ?? new Date(0))
      const reminders = b.billingPayments.flatMap((p) => p.reminders).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
      const last = reminders[0]
      return {
        businessId: b.id,
        businessName: b.name,
        overdueCents: b.billingPayments.reduce((sum, p) => sum + p.valueCents, 0),
        daysOverdue: daysOverdue(dbDateToLocal(oldest), today),
        lastReminder: last === undefined ? null : { step: last.step, at: last.createdAt },
      }
    })
    .filter((r) => r.daysOverdue >= reviewDays)
    .sort((a, b) => b.daysOverdue - a.daysOverdue || a.businessName.localeCompare(b.businessName, 'pt-BR'))
  return { overdue, paidSuspended: suspended.map((b) => ({ businessId: b.id, businessName: b.name })) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Situação por loja

export type BillingSituation = { kind: 'none' | 'ok' | 'due_soon' | 'overdue'; days: number | null }

function situationOf(payments: { dueDate: string; status: BillingPaymentStatus }[], hasActiveSubscription: boolean, today: string, windowDays: number): BillingSituation {
  const open = payments.filter((p) => OPEN_STATUSES.includes(p.status)).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const oldest = open[0]
  if (oldest !== undefined && oldest.dueDate < today) return { kind: 'overdue', days: daysOverdue(oldest.dueDate, today) }
  if (!hasActiveSubscription) return { kind: 'none', days: null }
  if (oldest !== undefined && payableBucket(oldest.dueDate, today, windowDays) === 'payable') {
    return { kind: 'due_soon', days: daysBetween(today, oldest.dueDate) }
  }
  return { kind: 'ok', days: null }
}

/** "Em dia", "vence em X dias", "vencida há X dias" ou "sem cobrança" de cada loja pedida. */
export async function billingSituations(actor: PlatformAdminActor, businessIds: string[], now: Date): Promise<Record<string, BillingSituation>> {
  assertPlatformAdmin(actor)
  const today = todayIn(TZ, now)
  const ids = [...new Set(businessIds)].filter((id) => UUID.safeParse(id).success)
  const out: Record<string, BillingSituation> = Object.fromEntries(ids.map((id) => [id, { kind: 'none', days: null } satisfies BillingSituation]))
  if (ids.length === 0) return out
  const { windowDays } = await settingsOf()
  const [open, active] = await Promise.all([
    prisma.billingPayment.findMany({ where: openWhere({ businessId: { in: ids } }), select: { businessId: true, dueDate: true, status: true } }),
    prisma.billingSubscription.findMany({ where: { businessId: { in: ids }, status: 'ACTIVE' }, select: { businessId: true } }),
  ])
  const activeIds = new Set(active.map((s) => s.businessId))
  for (const id of ids) {
    out[id] = situationOf(
      open.filter((p) => p.businessId === id).map((p) => ({ dueDate: dbDateToLocal(p.dueDate), status: p.status })),
      activeIds.has(id),
      today,
      windowDays,
    )
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// Aba Cobrança da loja

export type BusinessBillingPayment = PaymentRow & { netValueCents: number | null; actions: PaymentAction[]; version: number; upcoming: boolean }

export type BusinessBilling = {
  settingsConnected: boolean
  subscription: {
    id: string
    status: BillingSubscriptionStatus
    valueCents: number
    dueDay: number
    method: BillingMethod
    /** Multa e juros da própria mensalidade (os que o Asaas cobra), em pontos-base. */
    fineBp: number
    interestMonthBp: number
    remindersPaused: boolean
    version: number
  } | null
  publicUrl: string | null
  situation: BillingSituation
  payments: BusinessBillingPayment[]
  upcomingReminders: { step: BillingReminderStep; date: string }[]
  timeline: { at: Date; label: string }[]
  paidWhileSuspended: boolean
  alertCancelFailed: boolean
  owner: { name: string; email: string; phone: string | null } | null
  document: string | null
  businessVersion: number
  defaults: { valueCents: number | null; dueDay: number | null; method: BillingMethod | null }
}

const AUDIT_LABELS: Record<string, string> = {
  'billing.subscription_created': 'Mensalidade ativada',
  'billing.subscription_canceled': 'Mensalidade cancelada',
  'billing.subscription_cancel_failed': 'Falha ao cancelar a mensalidade no Asaas',
  'billing.subscription_value_changed': 'Valor da mensalidade alterado',
  'billing.reminders_paused': 'Avisos pausados',
  'billing.reminders_resumed': 'Avisos retomados',
  'billing.payment_updated': 'Mês alterado',
  'billing.payment_received_in_cash': 'Recebimento em dinheiro registrado',
  'billing.payment_cash_undone': 'Recebimento em dinheiro desfeito',
  'billing.payment_refunded': 'Estorno pedido',
  'billing.payment_canceled': 'Mês cancelado',
  'billing.payment_restored': 'Mês restaurado',
  'billing.reminder_sent': 'Aviso marcado como enviado',
  'billing.reminder_skipped': 'Aviso pulado',
}

const EVENT_LABELS: Record<string, string> = {
  PAYMENT_CREATED: 'cobrança criada',
  PAYMENT_UPDATED: 'pagamento atualizado',
  PAYMENT_CONFIRMED: 'pagamento confirmado',
  PAYMENT_RECEIVED: 'pagamento recebido',
  PAYMENT_OVERDUE: 'pagamento vencido',
  PAYMENT_DELETED: 'cobrança excluída',
  PAYMENT_RESTORED: 'cobrança restaurada',
  PAYMENT_REFUNDED: 'pagamento estornado',
  PAYMENT_PARTIALLY_REFUNDED: 'pagamento estornado em parte',
  PAYMENT_REFUND_IN_PROGRESS: 'estorno em andamento',
  PAYMENT_REFUND_DENIED: 'estorno negado',
  PAYMENT_RECEIVED_IN_CASH_UNDONE: 'recebimento em dinheiro desfeito',
  PAYMENT_BANK_SLIP_VIEWED: 'boleto visualizado',
  PAYMENT_CHECKOUT_VIEWED: 'fatura visualizada',
  PAYMENT_CHARGEBACK_REQUESTED: 'chargeback solicitado',
  PAYMENT_CHARGEBACK_DISPUTE: 'chargeback em disputa',
  PAYMENT_AWAITING_CHARGEBACK_REVERSAL: 'aguardando reversão de chargeback',
  PAYMENT_AWAITING_RISK_ANALYSIS: 'em análise de risco',
  PAYMENT_APPROVED_BY_RISK_ANALYSIS: 'aprovado na análise de risco',
  PAYMENT_REPROVED_BY_RISK_ANALYSIS: 'reprovado na análise de risco',
  SUBSCRIPTION_CREATED: 'assinatura criada',
  SUBSCRIPTION_UPDATED: 'assinatura atualizada',
  SUBSCRIPTION_INACTIVATED: 'assinatura inativada',
  SUBSCRIPTION_DELETED: 'assinatura excluída',
}

const EVENTS_LIMIT = 50

/** Eventos do Asaas (inclusive os sintéticos) cujo corpo cita um mês ou a assinatura da loja; `billing_events` não tem vínculo com a loja. */
async function asaasEvents(paymentIds: string[], subscriptionIds: string[]): Promise<{ at: Date; label: string }[]> {
  if (paymentIds.length === 0 && subscriptionIds.length === 0) return []
  const rows = await prisma.$queryRaw<{ type: string; received_at: Date }[]>`
    SELECT type, received_at FROM billing_events
    WHERE payload->'payment'->>'id' = ANY(${paymentIds}::text[]) OR payload->'subscription'->>'id' = ANY(${subscriptionIds}::text[])
    ORDER BY received_at DESC LIMIT ${EVENTS_LIMIT}`
  return rows.map((r) => ({ at: r.received_at, label: `Asaas: ${EVENT_LABELS[r.type] ?? r.type}` }))
}

function stepOf(metadata: Prisma.JsonValue): BillingReminderStep | null {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return null
  const step = metadata.step
  return typeof step === 'string' && step in STEP_LABELS ? (step as BillingReminderStep) : null
}

/** "Pagou, pode reativar": conta suspensa, com mensalidade ativa e nenhum mês vencido em aberto. Uma só regra para a lista, o banner e a aba. */
function isPaidWhileSuspended(status: BusinessStatus, hasActiveSubscription: boolean, overdueCount: number): boolean {
  return status === 'SUSPENDED' && hasActiveSubscription && overdueCount === 0
}

/** Só a regra "pagou, pode reativar" da loja (três consultas leves), para o cabeçalho da conta. Loja inexistente: `false`. */
export async function paidWhileSuspendedFor(actor: PlatformAdminActor, businessId: string, now: Date): Promise<boolean> {
  assertPlatformAdmin(actor)
  if (!UUID.safeParse(businessId).success) return false
  const today = todayIn(TZ, now)
  const [business, activeSubscriptions, overdueCount] = await Promise.all([
    prisma.business.findUnique({ where: { id: businessId }, select: { status: true } }),
    prisma.billingSubscription.count({ where: { businessId, status: 'ACTIVE' } }),
    prisma.billingPayment.count({ where: openWhere({ businessId, dueDate: { lt: db(today) } }) }),
  ])
  return business !== null && isPaidWhileSuspended(business.status, activeSubscriptions > 0, overdueCount)
}

/** Tudo da aba Cobrança da loja. O documento só sai daqui para a tela; nunca vai para auditoria nem log. */
export async function businessBilling(actor: PlatformAdminActor, businessId: string, now: Date): Promise<BusinessBilling> {
  assertPlatformAdmin(actor)
  const business = UUID.safeParse(businessId).success
    ? await prisma.business.findUnique({
        where: { id: businessId },
        select: {
          status: true,
          document: true,
          version: true,
          memberships: OWNER_SELECT,
          billingCustomer: { select: { publicToken: true, document: true } },
        },
      })
    : null
  if (business === null) throw new DomainError('not_found', 'Conta não encontrada.')
  const today = todayIn(TZ, now)
  const [settings, cfg, subscriptions, payments, audits] = await Promise.all([
    prisma.billingSettings.findUnique({ where: { id: 1 }, select: { apiKeyEnc: true, defaultValueCents: true, defaultDueDay: true, defaultMethod: true } }),
    settingsOf(),
    prisma.billingSubscription.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, select: { id: true, asaasSubscriptionId: true, status: true, valueCents: true, firstDueDate: true, method: true, fineBp: true, interestMonthBp: true, remindersPaused: true, version: true } }),
    prisma.billingPayment.findMany({
      where: { businessId },
      orderBy: [{ dueDate: 'desc' }, { id: 'desc' }],
      take: 120,
      include: { ...ROW_INCLUDE, subscription: { select: { status: true } }, reminders: { select: { step: true, status: true, createdAt: true } } },
    }),
    prisma.auditLog.findMany({ where: { businessId, action: { startsWith: 'billing.' } }, orderBy: { createdAt: 'desc' }, take: 50, select: { action: true, actorName: true, metadata: true, createdAt: true } }),
  ])
  const current = subscriptions.find((s) => s.status !== 'CANCELED') ?? null
  const rows: BusinessBillingPayment[] = payments.map((p) => {
    const sent = p.reminders.filter((r) => r.status === 'SENT').sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
    const base = toRow({ ...p, reminders: sent === undefined ? [] : [{ step: sent.step, createdAt: sent.createdAt }] }, today)
    return {
      ...base,
      netValueCents: p.netValueCents,
      actions: allowedPaymentActions(p),
      version: p.version,
      upcoming: OPEN_STATUSES.includes(p.status) && payableBucket(base.dueDate, today, cfg.windowDays) === 'upcoming',
    }
  })
  // A lista é cortada em 120 linhas; situação e "pagou suspensa" vêm de consultas próprias.
  const [situations, overdueCount, events] = await Promise.all([
    billingSituations(actor, [businessId], now),
    prisma.billingPayment.count({ where: openWhere({ businessId, dueDate: { lt: db(today) } }) }),
    asaasEvents(
      (await prisma.billingPayment.findMany({ where: { businessId }, select: { asaasPaymentId: true } })).map((p) => p.asaasPaymentId),
      subscriptions.flatMap((x) => (x.asaasSubscriptionId === null ? [] : [x.asaasSubscriptionId])),
    ),
  ])
  const situation = situations[businessId] ?? { kind: 'none', days: null }
  // Próximos avisos: as etapas que ainda virão para o mês a pagar mais antigo.
  const payable = payments.filter((p) => OPEN_STATUSES.includes(p.status) && payableBucket(dbDateToLocal(p.dueDate), today, cfg.windowDays) === 'payable').sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0]
  const upcoming =
    payable === undefined || current?.remindersPaused === true
      ? []
      : upcomingReminders(cfg.steps, dbDateToLocal(payable.dueDate), today, payable.reminders.map((r) => r.step))
  const timeline = [
    ...audits.map((a) => {
      const step = stepOf(a.metadata)
      const label = `${AUDIT_LABELS[a.action] ?? 'Ação na cobrança'}${step === null ? '' : ` (${STEP_LABELS[step]})`} por ${a.actorName}`
      return { at: a.createdAt, label }
    }),
    ...events,
    ...payments.map((p) => ({ at: p.createdAt, label: `Mês de ${monthLabel(dbDateToLocal(p.originalDueDate))} gerado` })),
    ...payments.flatMap((p) => (p.paidAt !== null && PAID_STATUSES.includes(p.status) ? [{ at: p.paidAt, label: `Mês de ${monthLabel(dbDateToLocal(p.originalDueDate))} pago (${formatBrl(p.valueCents)})` }] : [])),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 50)
  const owner = business.memberships[0]?.user
  return {
    settingsConnected: settings?.apiKeyEnc != null,
    subscription: current === null ? null : { id: current.id, status: current.status, valueCents: current.valueCents, dueDay: Number(dbDateToLocal(current.firstDueDate).slice(8, 10)), method: current.method, fineBp: current.fineBp, interestMonthBp: current.interestMonthBp, remindersPaused: current.remindersPaused, version: current.version },
    publicUrl: current !== null && business.billingCustomer !== null ? areaLink('app', `/pagar/${business.billingCustomer.publicToken}`) : null,
    situation,
    payments: rows,
    upcomingReminders: upcoming,
    timeline,
    paidWhileSuspended: isPaidWhileSuspended(business.status, subscriptions.some((s) => s.status === 'ACTIVE'), overdueCount),
    alertCancelFailed: subscriptions.some((s) => s.status === 'CANCEL_FAILED'),
    owner: owner === undefined ? null : { name: owner.name, email: owner.email, phone: owner.phone },
    document: business.document ?? business.billingCustomer?.document ?? null,
    businessVersion: business.version,
    defaults: { valueCents: settings?.defaultValueCents ?? null, dueDay: settings?.defaultDueDay ?? null, method: settings?.defaultMethod ?? null },
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Contadores do menu e do banner

/** `queueCount` e `reviewCount` do menu; `paidToday` (meses pagos hoje) e `overdueToday` (meses vencidos em aberto). */
export async function billingOverview(
  actor: PlatformAdminActor,
  now: Date,
): Promise<{ queueCount: number; reviewCount: number; paidToday: number; overdueToday: number }> {
  assertPlatformAdmin(actor)
  const today = todayIn(TZ, now)
  const day = localDayRange(today, TZ)
  const [queue, review, paidToday, overdueToday] = await Promise.all([
    reminderQueue(actor, now),
    suspensionReview(actor, now),
    prisma.billingPayment.count({ where: inStore({ status: { in: [...PAID_STATUSES] }, paidAt: { gte: day.start, lt: day.end } }) }),
    prisma.billingPayment.count({ where: inStore(openWhere({ dueDate: { lt: db(today) } })) }),
  ])
  return { queueCount: queue.length, reviewCount: review.overdue.length + review.paidSuspended.length, paidToday, overdueToday }
}

/** Só a situação do webhook, para o aviso do painel; não pede ator porque não mostra dado de ninguém. */
export async function billingAlert(): Promise<'INTERRUPTED' | 'ERROR' | null> {
  const s = await prisma.billingSettings.findUnique({ where: { id: 1 }, select: { webhookStatus: true } })
  return s?.webhookStatus === 'INTERRUPTED' || s?.webhookStatus === 'ERROR' ? s.webhookStatus : null
}
