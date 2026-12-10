import 'server-only'
import type { Actor } from '@/server/auth/actor'
import { assertPlatformAdmin } from '@/server/auth/platform-actor'
import { areaLink } from '@/server/area-links'
import { prisma } from '@/server/db/client'
import type {
  BillingCycle,
  BillingMethod,
  BillingPaymentStatus,
  BillingSubscriptionStatus,
  BusinessStatus,
  Prisma,
} from '@/server/db/generated/client'
import { DomainError, z } from '@/server/domain/errors'
import { formatBrl } from '@/server/notifications/render'
import { addDays, addMonths, daysBetween, dbDateToLocal, isLocalDate, localMonthRange, localDayRange, localToDbDate, todayIn } from '@/server/time'
import { allowedPaymentActions, type PaymentAction } from './payment-actions'
import { currentTrial, TRIAL_SELECT } from './trial'
import type { TrialView } from './trial-dates'
import { daysOverdue, effectiveStatus, OPEN_STATUSES, PAID_STATUSES, payableBucket } from './status'

/*
 * Consultas do painel de cobrança (spec 7, 8 e 9): números, lista de meses e a aba da loja. Só leitura, só para o admin da plataforma. Lojas arquivadas ficam de fora de tudo, exceto da aba da própria
 * loja. Dia, mês e vencido efetivo sempre pelo dia de São Paulo, vindo de `now`.
 */

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

const TZ = 'America/Sao_Paulo'
const PAGE_SIZE = 40
const DEFAULT_WINDOW_DAYS = 10
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const UUID = z.uuid()

const NOT_ARCHIVED = { status: { not: 'ARCHIVED' } } satisfies Prisma.BusinessWhereInput
const OWNER_SELECT = {
  where: { role: 'OWNER', active: true },
  orderBy: { createdAt: 'asc' },
  take: 1,
  select: { user: { select: { name: true, email: true, phone: true } } },
} satisfies Prisma.Business$membershipsArgs

/** `2027-01-10` → `jan/2027`. */
function monthLabel(local: string): string {
  return `${MONTHS[Number(local.slice(5, 7)) - 1] ?? '???'}/${local.slice(0, 4)}`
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

async function windowDaysOf(): Promise<number> {
  const s = await prisma.billingSettings.findUnique({ where: { id: 1 }, select: { payableWindowDays: true } })
  return s?.payableWindowDays ?? DEFAULT_WINDOW_DAYS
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

/** Receita mensal recorrente: a anual vale 1/12. */
function mrrOf(sums: { cycle: BillingCycle; _sum: { valueCents: number | null } }[]): number {
  const total = (c: BillingCycle): number => sums.find((x) => x.cycle === c)?._sum.valueCents ?? 0
  return total('MONTHLY') + Math.round(total('YEARLY') / 12)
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
    prisma.billingSubscription.groupBy({ by: ['cycle'], where: { status: 'ACTIVE', business: NOT_ARCHIVED }, _sum: { valueCents: true } }),
  ])
  const base = overdueCents + receivedMonthCents
  return {
    toReceiveMonthCents,
    receivedMonthCents,
    overdueCents,
    mrrCents: mrrOf(mrr),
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
} satisfies Prisma.BillingPaymentInclude

type RowSource = Prisma.BillingPaymentGetPayload<{ include: typeof ROW_INCLUDE }>

function toRow(p: RowSource, today: string): PaymentRow {
  const dueDate = dbDateToLocal(p.dueDate)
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
  // A forma é a da mensalidade: o mês só guarda a que o pagador usou (Pix, boleto ou cartão).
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
  const windowDays = await windowDaysOf()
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
// Situação por loja

/** No teste (`trial`) e com o teste acabado sem cobrança (`trial_ended`) vem também o último dia grátis. */
export type BillingSituation =
  | { kind: 'none' | 'ok' | 'due_soon' | 'overdue'; days: number | null }
  | { kind: 'trial' | 'trial_ended'; days: number | null; lastFreeDay: string }

function situationOf(payments: { dueDate: string; status: BillingPaymentStatus }[], hasActiveSubscription: boolean, trial: TrialView | null, today: string, windowDays: number): BillingSituation {
  const open = payments.filter((p) => OPEN_STATUSES.includes(p.status)).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const oldest = open[0]
  if (oldest !== undefined && oldest.dueDate < today) return { kind: 'overdue', days: daysOverdue(oldest.dueDate, today) }
  if (trial !== null) {
    return trial.state === 'active' ? { kind: 'trial', days: trial.daysLeft, lastFreeDay: trial.lastFreeDay } : { kind: 'trial_ended', days: null, lastFreeDay: trial.lastFreeDay }
  }
  if (!hasActiveSubscription) return { kind: 'none', days: null }
  if (oldest !== undefined && payableBucket(oldest.dueDate, today, windowDays) === 'payable') {
    return { kind: 'due_soon', days: daysBetween(today, oldest.dueDate) }
  }
  return { kind: 'ok', days: null }
}

/** "Vencida há X dias", "em teste até", "teste acabou", "vence em X dias", "em dia" ou "sem cobrança" de cada loja pedida, nesta ordem. */
export async function billingSituations(actor: PlatformAdminActor, businessIds: string[], now: Date): Promise<Record<string, BillingSituation>> {
  assertPlatformAdmin(actor)
  const today = todayIn(TZ, now)
  const ids = [...new Set(businessIds)].filter((id) => UUID.safeParse(id).success)
  const out: Record<string, BillingSituation> = Object.fromEntries(ids.map((id) => [id, { kind: 'none', days: null } satisfies BillingSituation]))
  if (ids.length === 0) return out
  const windowDays = await windowDaysOf()
  const [open, businesses] = await Promise.all([
    prisma.billingPayment.findMany({ where: openWhere({ businessId: { in: ids } }), select: { businessId: true, dueDate: true, status: true } }),
    prisma.business.findMany({ where: { id: { in: ids } }, select: { id: true, ...TRIAL_SELECT } }),
  ])
  const byId = new Map(businesses.map((b) => [b.id, b]))
  for (const id of ids) {
    const business = byId.get(id)
    out[id] = situationOf(
      open.filter((p) => p.businessId === id).map((p) => ({ dueDate: dbDateToLocal(p.dueDate), status: p.status })),
      business?.billingSubscriptions.some((s) => s.status === 'ACTIVE') ?? false,
      business === undefined ? null : currentTrial(business, today),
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
    cycle: BillingCycle
    /** O plano da ativação (cópia do momento); `null` na cobrança antiga, feita sem plano. */
    planName: string | null
    commitmentMonths: number
    /** Fidelidade até esta data (`AAAA-MM-DD`); `null` sem fidelidade. */
    commitmentUntil: string | null
    /** A fidelidade ainda vale hoje: cancelar antes dela pede aviso. */
    commitmentActive: boolean
    /** O vencimento em aberto mais antigo. */
    nextDueDate: string | null
    /** Multa e juros da própria mensalidade (os que o Asaas cobra), em pontos-base. */
    fineBp: number
    interestMonthBp: number
    version: number
  } | null
  publicUrl: string | null
  situation: BillingSituation
  payments: BusinessBillingPayment[]
  timeline: { at: Date; label: string }[]
  paidWhileSuspended: boolean
  alertCancelFailed: boolean
  owner: { name: string; email: string; phone: string | null } | null
  document: string | null
  businessVersion: number
  /** O plano anexado à conta (nulo: nenhum). */
  attachedPlanId: string | null
  /** O teste grátis que vale agora, ou que acabou sem cobrança; `null`: sem teste (ou a cobrança já começou). */
  trial: TrialView | null
}

const AUDIT_LABELS: Record<string, string> = {
  'billing.subscription_created': 'Link de cobrança gerado',
  'billing.subscription_canceled': 'Cobrança cancelada',
  'billing.subscription_cancel_failed': 'Falha ao cancelar a cobrança no Asaas',
  'billing.subscription_value_changed': 'Valor da cobrança alterado',
  'billing.payment_updated': 'Mês alterado',
  'billing.payment_received_in_cash': 'Recebimento em dinheiro registrado',
  'billing.payment_cash_undone': 'Recebimento em dinheiro desfeito',
  'billing.payment_refunded': 'Estorno pedido',
  'billing.payment_canceled': 'Mês cancelado',
  'billing.payment_restored': 'Mês restaurado',
  'billing.plan_attached': 'Plano anexado',
  'billing.plan_detached': 'Plano removido',
  'billing.trial_set': 'Teste grátis definido',
  'billing.trial_ended': 'Teste grátis encerrado',
  'billing.trial_removed': 'Teste grátis retirado',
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
          ...TRIAL_SELECT,
          document: true,
          version: true,
          billingPlanId: true,
          memberships: OWNER_SELECT,
          billingCustomer: { select: { publicToken: true, document: true } },
        },
      })
    : null
  if (business === null) throw new DomainError('not_found', 'Conta não encontrada.')
  const today = todayIn(TZ, now)
  const [settings, windowDays, subscriptions, payments, audits] = await Promise.all([
    prisma.billingSettings.findUnique({ where: { id: 1 }, select: { apiKeyEnc: true } }),
    windowDaysOf(),
    prisma.billingSubscription.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, select: { id: true, asaasSubscriptionId: true, status: true, valueCents: true, firstDueDate: true, method: true, cycle: true, planName: true, commitmentMonths: true, fineBp: true, interestMonthBp: true, version: true } }),
    prisma.billingPayment.findMany({
      where: { businessId },
      orderBy: [{ dueDate: 'desc' }, { id: 'desc' }],
      take: 120,
      include: { ...ROW_INCLUDE, subscription: { select: { status: true } } },
    }),
    prisma.auditLog.findMany({ where: { businessId, action: { startsWith: 'billing.' } }, orderBy: { createdAt: 'desc' }, take: 50, select: { action: true, actorName: true, metadata: true, createdAt: true } }),
  ])
  const current = subscriptions.find((s) => s.status !== 'CANCELED') ?? null
  const rows: BusinessBillingPayment[] = payments.map((p) => {
    const base = toRow(p, today)
    return {
      ...base,
      netValueCents: p.netValueCents,
      actions: allowedPaymentActions(p),
      version: p.version,
      upcoming: OPEN_STATUSES.includes(p.status) && payableBucket(base.dueDate, today, windowDays) === 'upcoming',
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
  const timeline = [
    ...audits.map((a) => {
      const label = `${AUDIT_LABELS[a.action] ?? 'Ação na cobrança'} por ${a.actorName}`
      return { at: a.createdAt, label }
    }),
    ...events,
    ...payments.map((p) => ({ at: p.createdAt, label: `Mês de ${monthLabel(dbDateToLocal(p.originalDueDate))} gerado` })),
    ...payments.flatMap((p) => (p.paidAt !== null && PAID_STATUSES.includes(p.status) ? [{ at: p.paidAt, label: `Mês de ${monthLabel(dbDateToLocal(p.originalDueDate))} pago (${formatBrl(p.valueCents)})` }] : [])),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 50)
  const owner = business.memberships[0]?.user
  const commitmentUntil = current !== null && current.commitmentMonths > 0 ? addMonths(dbDateToLocal(current.firstDueDate), current.commitmentMonths) : null
  return {
    settingsConnected: settings?.apiKeyEnc != null,
    subscription:
      current === null
        ? null
        : {
            id: current.id,
            status: current.status,
            valueCents: current.valueCents,
            dueDay: Number(dbDateToLocal(current.firstDueDate).slice(8, 10)),
            method: current.method,
            cycle: current.cycle,
            planName: current.planName,
            commitmentMonths: current.commitmentMonths,
            commitmentUntil,
            commitmentActive: commitmentUntil !== null && commitmentUntil > today,
            nextDueDate: rows.filter((p) => OPEN_STATUSES.includes(p.status)).map((p) => p.dueDate).sort()[0] ?? null,
            fineBp: current.fineBp,
            interestMonthBp: current.interestMonthBp,
            version: current.version,
          },
    publicUrl: current !== null && business.billingCustomer !== null ? areaLink('app', `/pagar/${business.billingCustomer.publicToken}`) : null,
    situation,
    payments: rows,
    timeline,
    paidWhileSuspended: isPaidWhileSuspended(business.status, subscriptions.some((s) => s.status === 'ACTIVE'), overdueCount),
    alertCancelFailed: subscriptions.some((s) => s.status === 'CANCEL_FAILED'),
    owner: owner === undefined ? null : { name: owner.name, email: owner.email, phone: owner.phone },
    document: business.document ?? business.billingCustomer?.document ?? null,
    businessVersion: business.version,
    attachedPlanId: business.billingPlanId,
    trial: currentTrial(business, today),
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Contadores da visão geral

/** `paidToday` (meses pagos hoje) e `overdueToday` (meses vencidos em aberto). */
export async function billingOverview(actor: PlatformAdminActor, now: Date): Promise<{ paidToday: number; overdueToday: number }> {
  assertPlatformAdmin(actor)
  const today = todayIn(TZ, now)
  const day = localDayRange(today, TZ)
  const [paidToday, overdueToday] = await Promise.all([
    prisma.billingPayment.count({ where: inStore({ status: { in: [...PAID_STATUSES] }, paidAt: { gte: day.start, lt: day.end } }) }),
    prisma.billingPayment.count({ where: inStore(openWhere({ dueDate: { lt: db(today) } })) }),
  ])
  return { paidToday, overdueToday }
}

/** Só a situação do webhook, para o aviso do painel; não pede ator porque não mostra dado de ninguém. */
export async function billingAlert(): Promise<'INTERRUPTED' | 'ERROR' | null> {
  const s = await prisma.billingSettings.findUnique({ where: { id: 1 }, select: { webhookStatus: true } })
  return s?.webhookStatus === 'INTERRUPTED' || s?.webhookStatus === 'ERROR' ? s.webhookStatus : null
}
