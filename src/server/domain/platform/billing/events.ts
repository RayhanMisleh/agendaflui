import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { prisma } from '@/server/db/client'
import type { Prisma } from '@/server/db/generated/client'
import { isUniqueViolation, z } from '@/server/domain/errors'
import { IntegrationError } from '@/server/integrations'
import { addMinutes } from '@/server/time'
import { checkWebhookToken, readAsaasCreds } from '../asaas-secrets'
import { applyPayment, applySubscription, type Clock } from './sync'

/*
 * Caixa de entrada do webhook do Asaas e o processador único: o webhook e as ações dos admins (eventos sintéticos) gravam em
 * `billing_events`, e `processEvent` é o único caminho que aplica estado. Processar é idempotente (`processedAt`). O estado vem
 * sempre da consulta à API (`sync.ts`), nunca do corpo do evento. Falha de rede deixa o evento pendente para o agendador.
 */

export type EventResult = 'applied' | 'ignored' | 'pending'

const systemClock: Clock = () => new Date()

/** Eventos mais novos que isto ainda estão a caminho do `after()` do webhook: o agendador não os pega. */
const MIN_AGE_MINUTES = 2
const MAX_ATTEMPTS = 8
const DEFAULT_BATCH = 50

const payloadSchema = z.looseObject({
  event: z.string(),
  payment: z.looseObject({ id: z.string() }).optional(),
  subscription: z.looseObject({ id: z.string() }).optional(),
})

/** Confere o cabeçalho `asaas-access-token` do webhook (a rota não importa o leitor de segredos). */
export function checkAsaasWebhookToken(token: string | null): ReturnType<typeof checkWebhookToken> {
  return checkWebhookToken(token)
}

/**
 * Grava o evento do webhook (idempotente pelo `id` do evento, ou pelo SHA-256 do corpo quando faltar). `null`: o JSON não é um
 * evento (sem `event`). Falha de banco sobe: o webhook responde 500 e o Asaas reenvia.
 */
export async function storeWebhookEvent(raw: unknown, now: Date): Promise<{ id: string; isNew: boolean } | null> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const type = Reflect.get(raw, 'event')
  if (typeof type !== 'string' || type === '') return null
  const sent = Reflect.get(raw, 'id')
  const eventId = typeof sent === 'string' && sent !== '' ? sent : createHash('sha256').update(JSON.stringify(raw)).digest('hex')
  const payload: Prisma.InputJsonValue = JSON.parse(JSON.stringify(raw))
  try {
    const row = await prisma.billingEvent.create({ data: { eventId, type, payload, receivedAt: now, source: 'WEBHOOK' }, select: { id: true } })
    return { id: row.id, isNew: true }
  } catch (err) {
    if (!isUniqueViolation(err)) throw err
    const row = await prisma.billingEvent.findUniqueOrThrow({ where: { eventId }, select: { id: true } })
    return { id: row.id, isNew: false }
  }
}

/** Grava, na transação de quem pede, um evento sintético (`synthetic:<uuid>`); devolve o id da linha para `processEvent`. */
export async function recordSyntheticEvent(
  tx: Prisma.TransactionClient,
  i: { type: string; paymentId?: string; subscriptionId?: string },
  now: Date,
): Promise<string> {
  const payload: Prisma.InputJsonValue = {
    event: i.type,
    ...(i.paymentId === undefined ? {} : { payment: { id: i.paymentId } }),
    ...(i.subscriptionId === undefined ? {} : { subscription: { id: i.subscriptionId } }),
  }
  const row = await tx.billingEvent.create({
    data: { eventId: `synthetic:${randomUUID()}`, type: i.type, payload, receivedAt: now, source: 'SYNTHETIC' },
    select: { id: true },
  })
  return row.id
}

function logFailure(event: string, err: unknown): void {
  console.error(JSON.stringify({ level: 'error', event, error: err instanceof Error ? err.name : 'unknown' }))
}

/** Falha de banco ao marcar não sobe: o evento segue sem `processedAt` e o agendador o repete (processar é idempotente). */
async function markProcessed(id: string, now: Date): Promise<void> {
  try {
    await prisma.billingEvent.updateMany({ where: { id, processedAt: null }, data: { processedAt: now, error: null } })
  } catch (err) {
    logFailure('billing_event_mark_failed', err)
  }
}

async function markPending(id: string, code: string): Promise<void> {
  try {
    await prisma.billingEvent.updateMany({ where: { id, processedAt: null }, data: { attempts: { increment: 1 }, error: code.slice(0, 40) } })
  } catch (err) {
    logFailure('billing_event_mark_failed', err)
  }
}

/**
 * Aplica um evento (`rowId` é o `id` da linha em `billing_events`). Nunca lança: falha vira `pending` (tentativas + 1, código curto em
 * `error`, sem `processedAt`). O estado lido leva o relógio de antes de cada consulta (`clock`), não a hora de quem chamou.
 */
export async function processEvent(rowId: string, clock: Clock = systemClock): Promise<EventResult> {
  try {
    const row = await prisma.billingEvent.findUnique({ where: { id: rowId } })
    if (row === null || row.processedAt !== null) return 'ignored'
    const parsed = payloadSchema.safeParse(row.payload)
    if (!parsed.success) {
      await markProcessed(row.id, clock())
      return 'ignored'
    }
    const { event: type, payment, subscription } = parsed.data
    try {
      const outcome = await dispatch(type, payment?.id ?? null, subscription?.id ?? null, clock)
      if (outcome === 'pending') {
        await markPending(row.id, 'activation_pending')
        return 'pending'
      }
      await markProcessed(row.id, clock())
      return outcome
    } catch (err) {
      const code = err instanceof IntegrationError ? err.code : 'internal'
      console.error(JSON.stringify({ level: 'error', event: 'billing_event_failed', type, error: err instanceof Error ? err.name : 'unknown', code }))
      await markPending(row.id, code)
      return 'pending'
    }
  } catch (err) {
    logFailure('billing_event_unexpected', err)
    return 'pending'
  }
}

async function dispatch(type: string, paymentId: string | null, subscriptionId: string | null, clock: Clock): Promise<EventResult> {
  if (type.startsWith('SUBSCRIPTION_')) {
    if (subscriptionId === null || type === 'SUBSCRIPTION_CREATED') return 'ignored'
    const creds = await readAsaasCreds()
    if (creds === null) return 'ignored'
    return (await applySubscription(subscriptionId, { creds, clock, eventType: type })) === 'applied' ? 'applied' : 'ignored'
  }
  if (!type.startsWith('PAYMENT_') || paymentId === null) return 'ignored'
  if (type === 'PAYMENT_BANK_SLIP_VIEWED' || type === 'PAYMENT_CHECKOUT_VIEWED') {
    const r = await prisma.billingPayment.updateMany({ where: { asaasPaymentId: paymentId }, data: { viewedAt: clock() } })
    return r.count > 0 ? 'applied' : 'ignored'
  }
  const creds = await readAsaasCreds()
  if (creds === null) return 'ignored'
  const r = await applyPayment(paymentId, { creds, clock, eventType: type })
  if (r === 'pending') return 'pending'
  return r === 'applied' ? 'applied' : 'ignored'
}

/**
 * Reprocessa os eventos não processados (mais de 2 minutos, menos de 8 tentativas), do mais antigo ao mais novo. É a rede de
 * segurança do `after()` do webhook e dos eventos que ficaram pendentes. A idade é medida no início do lote; cada evento lê o
 * relógio de novo antes da própria consulta ao Asaas. `stop` (teto de tempo da rodada) interrompe o lote; o resto fica para a próxima.
 */
export async function processPendingEvents(clock: Clock = systemClock, o: { limit?: number; stop?: () => boolean } = {}): Promise<{ reprocessados: number; pendentes: number }> {
  const rows = await prisma.billingEvent.findMany({
    where: { processedAt: null, attempts: { lt: MAX_ATTEMPTS }, receivedAt: { lt: addMinutes(clock(), -MIN_AGE_MINUTES) } },
    orderBy: { receivedAt: 'asc' },
    take: o.limit ?? DEFAULT_BATCH,
    select: { id: true },
  })
  let reprocessados = 0
  let pendentes = 0
  for (const { id } of rows) {
    if (o.stop?.() === true) break
    if ((await processEvent(id, clock)) === 'pending') pendentes++
    else reprocessados++
  }
  return { reprocessados, pendentes }
}
