import 'server-only'
import { prisma } from '@/server/db/client'
import type { BillingMethod, BillingPayment, BillingSubscription } from '@/server/db/generated/client'
import { integrations, IntegrationError, type AsaasCreds, type AsaasPayment } from '@/server/integrations'
import { failureSummary, summarize } from '@/server/notifications/scheduler-runs'
import { adjustDueDate, dbDateToLocal, localDayRange, minuteOfDay, todayIn } from '@/server/time'
import { readAsaasCreds } from '../asaas-secrets'
import { processEvent, processPendingEvents, recordSyntheticEvent } from './events'
import { OPEN_STATUSES, localStatusFromAsaas } from './status'
import { deleteOpenMonthsInAsaas, dropReservation, failReservationCancel, importSubscriptionMonths, recoverReservation, retryFailedCancellations } from './subscriptions'
import { ensureBusinessDay, type Clock } from './sync'

/*
 * Rotinas do agendador: `billingRound` (toda rodada, com portões de 5 e 30 min em memória) e `billingDaily` (uma vez por dia,
 * com portão persistente). Nenhuma delas cobra nem cria nada no Asaas: o único POST/PUT é o ajuste de vencimento para dia útil
 * (idempotente). O estado sempre entra pelo processador único (`events.ts`), com evento sintético.
 */

const TIME_ZONE = 'America/Sao_Paulo'
const REPROCESS_GATE_MS = 5 * 60_000
const HEALTH_GATE_MS = 30 * 60_000
/** Teto de tempo de uma rodada de cobrança (as chamadas ao Asaas são lentas); o que não deu tempo fica para a próxima. */
export const ROUND_BUDGET_MS = 45_000
const ROUND_BATCH = 25
/** A rotina diária começa às 04:30 de São Paulo. */
const DAILY_START_MINUTE = 4 * 60 + 30
const DAILY_PAYMENT_LIMIT = 300
const RESERVATION_MIN_AGE_MS = 15 * 60_000
/** Linha `billing_daily` sem fim e mais velha que isto é uma execução interrompida: não bloqueia a do dia. */
const DAILY_STALE_MS = 2 * 60 * 60_000

const systemClock: Clock = () => new Date()

export type BillingRoundState = { lastReprocess: number; lastHealth: number }
export type BillingRoundResult = { reprocessados: number; pendentes: number; webhook: number }
export type BillingDailyResult = {
  conferidos: number
  importados: number
  ajustados: number
  pendentes: number
  reprocessados: number
  reservas: number
  cancelamentos: number
}

export function newBillingRoundState(): BillingRoundState {
  return { lastReprocess: Number.NEGATIVE_INFINITY, lastHealth: Number.NEGATIVE_INFINITY }
}

function warn(event: string, err: unknown): void {
  console.warn(JSON.stringify({ level: 'warn', event, error: err instanceof Error ? err.name : 'unknown' }))
}

/** Grava a situação do webhook só se a configuração ainda é a que a verificação leu (um "Desconectar" ou nova conexão no meio vence). */
async function writeWebhookStatus(webhookId: string, data: { webhookStatus: 'ACTIVE' | 'INTERRUPTED' | 'ERROR'; webhookError: string | null }): Promise<void> {
  await prisma.billingSettings.updateMany({ where: { id: 1, webhookId, webhookStatus: { not: 'DISCONNECTED' } }, data })
}

/** Saúde do webhook: reativa o interrompido e mantém `webhookStatus`. Devolve 1 se algo mudou ou foi reativado. */
async function checkWebhookHealth(creds: AsaasCreds): Promise<number> {
  const settings = await prisma.billingSettings.findUnique({ where: { id: 1 }, select: { webhookId: true, webhookStatus: true } })
  if (settings === null || settings.webhookId === null || settings.webhookStatus === 'DISCONNECTED') return 0
  const asaas = integrations().asaas
  try {
    const hook = await asaas.getWebhook(creds, settings.webhookId)
    if (hook === null) {
      await writeWebhookStatus(settings.webhookId, { webhookStatus: 'ERROR', webhookError: 'webhook_missing' })
      return settings.webhookStatus === 'ERROR' ? 0 : 1
    }
    if (hook.interrupted || !hook.enabled) {
      await asaas.reactivateWebhook(creds, settings.webhookId)
      await writeWebhookStatus(settings.webhookId, { webhookStatus: 'INTERRUPTED', webhookError: null })
      return 1
    }
    if (settings.webhookStatus === 'ACTIVE') return 0
    await writeWebhookStatus(settings.webhookId, { webhookStatus: 'ACTIVE', webhookError: null })
    return 1
  } catch (err) {
    if (err instanceof IntegrationError && err.code === 'revoked') {
      await writeWebhookStatus(settings.webhookId, { webhookStatus: 'ERROR', webhookError: 'revoked' })
      return settings.webhookStatus === 'ERROR' ? 0 : 1
    }
    // Asaas fora do ar: o estado fica como está e a próxima verificação tenta de novo.
    warn('billing_webhook_health_failed', err)
    return 0
  }
}

/**
 * Rodada de cobrança. A cada 5 min reprocessa os eventos pendentes; a cada 30 min confere a saúde do webhook. Sem integração
 * conectada não chama o Asaas. Os portões usam `now` e o `state` que o agendador guarda; o teto de 45 s corta o que sobrar.
 */
export async function billingRound(now: Date, state: BillingRoundState, o: { budgetMs?: number; elapsedMs?: () => number } = {}): Promise<BillingRoundResult> {
  const result: BillingRoundResult = { reprocessados: 0, pendentes: 0, webhook: 0 }
  const budgetMs = o.budgetMs ?? ROUND_BUDGET_MS
  const startedAt = performance.now()
  const elapsedMs = o.elapsedMs ?? (() => performance.now() - startedAt)
  const t = now.getTime()
  const reprocess = t - state.lastReprocess >= REPROCESS_GATE_MS
  const health = t - state.lastHealth >= HEALTH_GATE_MS
  if (reprocess) state.lastReprocess = t
  if (health) state.lastHealth = t
  if (!reprocess && !health) return result

  const creds = await readAsaasCreds()
  if (creds === null) return result
  if (reprocess) {
    const r = await processPendingEvents(undefined, { limit: ROUND_BATCH, stop: () => elapsedMs() >= budgetMs })
    result.reprocessados = r.reprocessados
    result.pendentes = r.pendentes
  }
  if (health && elapsedMs() < budgetMs) result.webhook = await checkWebhookHealth(creds)
  return result
}

/**
 * Portão persistente: só uma instância roda por dia. Dentro de uma transação, tenta a trava de plataforma e confere se já há
 * linha `billing_daily` do dia (São Paulo) que bloqueia: terminada com sucesso, ou em andamento há menos de 2 h. Linha com falha
 * (`ok = false`) ou interrompida (sem fim, mais velha que 2 h) não bloqueia, e a rotina roda de novo no mesmo dia. A linha do
 * dia é gravada ali mesmo, antes de soltar a trava.
 */
async function openDailyGate(now: Date): Promise<string | null> {
  const { start, end } = localDayRange(todayIn(TIME_ZONE, now), TIME_ZONE)
  return prisma.$transaction(async (tx) => {
    const [gate] = await tx.$queryRaw<{ locked: boolean }[]>`select pg_try_advisory_xact_lock(hashtextextended('platform:billing_daily', 0)) as locked`
    if (gate?.locked !== true) return null
    const stale = new Date(now.getTime() - DAILY_STALE_MS)
    const today = await tx.schedulerRun.findFirst({
      where: { kind: 'billing_daily', ok: true, startedAt: { gte: start, lt: end }, OR: [{ finishedAt: { not: null } }, { startedAt: { gte: stale } }] },
      select: { id: true },
    })
    if (today !== null) return null
    const row = await tx.schedulerRun.create({ data: { kind: 'billing_daily', startedAt: now, ok: true, summary: '' }, select: { id: true } })
    return row.id
  })
}

type Tally = BillingDailyResult

/** Grava um evento sintético e o passa pelo processador único. `true`: o estado local mudou. */
async function applySynthetic(i: { type: string; paymentId?: string; subscriptionId?: string }): Promise<boolean> {
  const id = await prisma.$transaction((tx) => recordSyntheticEvent(tx, i, systemClock()))
  return (await processEvent(id)) === 'applied'
}

/** Reservas `CREATING` com mais de 15 min: o POST pode ter sido executado e a resposta, perdida. Acha pelo `externalReference`. */
async function resolveReservations(creds: AsaasCreds, now: Date, tally: Tally): Promise<void> {
  const rows = await prisma.billingSubscription.findMany({ where: { status: 'CREATING', createdAt: { lt: new Date(now.getTime() - RESERVATION_MIN_AGE_MS) } }, orderBy: { createdAt: 'asc' } })
  for (const row of rows) {
    try {
      const found = await integrations().asaas.findSubscriptionByReference(creds, row.id)
      if (found === null || found.deleted || found.status !== 'ACTIVE') {
        await dropReservation(row.id)
        tally.reservas++
        continue
      }
      const business = await prisma.business.findUnique({ where: { id: row.businessId }, select: { status: true } })
      if (business?.status === 'ARCHIVED') {
        // Loja arquivada depois da reserva: a mensalidade não pode nascer. Apaga no Asaas, com o primeiro mês que ela gerou.
        try {
          await integrations().asaas.deleteSubscription(creds, found.id)
          await deleteOpenMonthsInAsaas(creds, found.id)
          await dropReservation(row.id)
        } catch (err) {
          if (!(err instanceof IntegrationError) || err.code === 'revoked') throw err
          // O `DELETE` falhou: a linha guarda o id do Asaas como `CANCEL_FAILED` e `retryFailedCancellations` termina o serviço.
          await failReservationCancel(row, found.id)
        }
        tally.reservas++
        continue
      }
      if (!(await recoverReservation(row, found.id))) continue
      tally.reservas++
      await importSubscriptionMonths(creds, row.id, found.id, now)
    } catch (err) {
      // Erro na consulta (ou nos meses, que entram depois pela conciliação): a reserva espera o dia seguinte.
      warn('billing_reservation_resolve_failed', err)
    }
  }
}

function differs(local: BillingPayment, remote: AsaasPayment): boolean {
  const status = localStatusFromAsaas({ status: remote.status, deleted: remote.deleted, valueCents: remote.valueCents, refundedCents: remote.refundedCents })
  return (status !== null && status !== local.status) || remote.valueCents !== local.valueCents || remote.dueDate !== dbDateToLocal(local.dueDate)
}

/** Meses em aberto: confere cada um com `GET /payments/{id}` (até 300 por dia, os de vencimento mais antigo primeiro). */
async function reconcilePayments(creds: AsaasCreds, today: string, tally: Tally): Promise<void> {
  const where = { status: { in: [...OPEN_STATUSES] }, subscription: { status: 'ACTIVE' as const, business: { status: { not: 'ARCHIVED' as const } } } }
  const [total, rows] = await Promise.all([
    prisma.billingPayment.count({ where }),
    prisma.billingPayment.findMany({ where, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: DAILY_PAYMENT_LIMIT }),
  ])
  tally.pendentes += Math.max(0, total - rows.length)
  for (const row of rows) {
    try {
      let remote = await integrations().asaas.getPayment(creds, row.asaasPaymentId)
      tally.conferidos++
      let adjusted = false
      // Mês em aberto, ainda por vencer, em dia não útil: repete o ajuste (o PUT anterior pode ter falhado).
      if (!remote.deleted && remote.status === 'PENDING' && remote.dueDate >= today) {
        const wanted = adjustDueDate(remote.dueDate)
        if (wanted.adjusted && (await ensureBusinessDay(row.asaasPaymentId, { creds }))) {
          remote = { ...remote, dueDate: wanted.date }
          adjusted = true
        }
      }
      if (differs(row, remote) && (await applySynthetic({ type: 'PAYMENT_UPDATED', paymentId: row.asaasPaymentId }))) adjusted = true
      if (adjusted) tally.ajustados++
    } catch (err) {
      warn('billing_daily_payment_failed', err)
      if (err instanceof IntegrationError && err.code === 'revoked') return
    }
  }
}

function methodDiffers(local: BillingMethod, remote: 'PIX' | 'BOLETO'): boolean {
  // O boleto do Asaas traz o QR PIX: `PIX_BOLETO` local não é rebaixado para `BOLETO`.
  return !(remote === 'BOLETO' && local === 'PIX_BOLETO') && local !== remote
}

/** Assinaturas `ACTIVE`: injeta os meses que faltam (`PAYMENT_CREATED` sintético) e compara valor e forma com o Asaas. */
async function reconcileSubscriptions(creds: AsaasCreds, tally: Tally): Promise<void> {
  const subs: BillingSubscription[] = await prisma.billingSubscription.findMany({ where: { status: 'ACTIVE', asaasSubscriptionId: { not: null }, business: { status: { not: 'ARCHIVED' } } } })
  const asaas = integrations().asaas
  for (const sub of subs) {
    const remoteId = sub.asaasSubscriptionId
    if (remoteId === null) continue
    try {
      const known = new Set((await prisma.billingPayment.findMany({ where: { subscriptionId: sub.id }, select: { asaasPaymentId: true } })).map((p) => p.asaasPaymentId))
      for (const p of await asaas.listSubscriptionPayments(creds, remoteId)) {
        if (p.deleted || known.has(p.id)) continue
        if (await applySynthetic({ type: 'PAYMENT_CREATED', paymentId: p.id })) tally.importados++
      }
      const remote = await asaas.getSubscription(creds, remoteId)
      if ((remote.deleted || remote.status !== 'ACTIVE' || remote.valueCents !== sub.valueCents || methodDiffers(sub.method, remote.billingType)) && (await applySynthetic({ type: 'SUBSCRIPTION_UPDATED', subscriptionId: remoteId }))) {
        tally.ajustados++
      }
    } catch (err) {
      warn('billing_daily_subscription_failed', err)
      if (err instanceof IntegrationError && err.code === 'revoked') return
    }
  }
}

/**
 * Conciliação diária (a partir de 04:30 de São Paulo). `null` quando não é a vez: antes do horário, já rodou hoje ou outra
 * instância tem a trava. Senão devolve as contagens; a linha `billing_daily` do dia já foi gravada pelo portão e aqui só recebe o
 * resumo. Passos: eventos pendentes, reservas `CREATING` esquecidas, meses em aberto, assinaturas e cancelamentos `CANCEL_FAILED`.
 */
export async function billingDaily(now: Date): Promise<BillingDailyResult | null> {
  if (minuteOfDay(now, TIME_ZONE) < DAILY_START_MINUTE) return null
  const rowId = await openDailyGate(now)
  if (rowId === null) return null
  const tally: Tally = { conferidos: 0, importados: 0, ajustados: 0, pendentes: 0, reprocessados: 0, reservas: 0, cancelamentos: 0 }
  try {
    const creds = await readAsaasCreds()
    if (creds !== null) {
      const events = await processPendingEvents(undefined, { limit: 200 })
      tally.reprocessados = events.reprocessados
      tally.pendentes += events.pendentes
      await resolveReservations(creds, now, tally)
      await reconcilePayments(creds, todayIn(TIME_ZONE, now), tally)
      await reconcileSubscriptions(creds, tally)
      tally.cancelamentos = await retryFailedCancellations(now)
    }
  } catch (err) {
    await prisma.schedulerRun.update({ where: { id: rowId }, data: { finishedAt: systemClock(), ok: false, summary: failureSummary(err) } }).catch(() => undefined)
    throw err
  }
  await prisma.schedulerRun.update({ where: { id: rowId }, data: { finishedAt: systemClock(), ok: true, summary: summarize(tally).slice(0, 200) } })
  return tally
}
