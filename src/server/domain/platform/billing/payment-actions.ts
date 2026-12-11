import 'server-only'
import type { Actor } from '@/server/auth/actor'
import { assertPlatformAdmin, requireActiveAdmin } from '@/server/auth/platform-actor'
import { prisma } from '@/server/db/client'
import type { BillingPayment, BillingSubscription, Prisma } from '@/server/db/generated/client'
import { lockKeyRaw } from '@/server/db/tenant'
import { auditPlatform } from '@/server/domain/audit'
import { DomainError, parse, z } from '@/server/domain/errors'
import { integrations, IntegrationError, type AsaasCreds } from '@/server/integrations'
import { adjustDueDate, dbDateToLocal, dueDateAdjustedNotice, isLocalDate, todayIn } from '@/server/time'
import { processEvent, recordSyntheticEvent } from './events'
import { OPEN_STATUSES } from './status'
import { credsOrThrow } from './creds'
import { checkTrial, conflito, fieldError, gatewayError, invalidState } from './subscriptions'

/*
 * Ações do admin sobre um mês (spec 6.7): alterar vencimento e valor, receber em dinheiro, desfazer, estornar, cancelar e
 * restaurar. Todas seguem o mesmo roteiro: confere a versão sob a trava da loja, chama o Asaas fora de transação, grava a
 * auditoria e um evento sintético e leva o estado pelo caminho único de `sync.ts` (o estado vem da consulta, não do pedido).
 */

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>
type PaymentRow = BillingPayment & { subscription: Pick<BillingSubscription, 'status'>; business: { trialEndsOn: Date | null } }

const PLATFORM_TIME_ZONE = 'America/Sao_Paulo'
const MAX_VALUE_CENTS = 100_000_000

const valueSchema = z.number('Informe o valor.').int('Informe o valor.').min(1, 'O valor precisa ser maior que zero.').max(MAX_VALUE_CENTS, 'Valor alto demais.')
const versionSchema = z.number('Versão inválida.').int('Versão inválida.').min(1, 'Versão inválida.')
const dateSchema = z.string('Informe a data.').refine(isLocalDate, 'Informe uma data válida.')
const updateSchema = z.strictObject({ dueDate: dateSchema.optional(), valueCents: valueSchema.optional(), version: versionSchema })
const receiveSchema = z.strictObject({ paymentDate: dateSchema, valueCents: valueSchema, version: versionSchema })
const versionOnlySchema = z.strictObject({ version: versionSchema })

export type PaymentAction = 'edit' | 'cash' | 'undoCash' | 'refund' | 'cancel' | 'restore'

/** Quando cada ação vale para um mês: as mesmas regras que as funções abaixo aplicam e que o painel usa para mostrar o menu. */
const ACTION_RULES: Record<PaymentAction, (p: Pick<BillingPayment, 'status'> & { subscription: Pick<BillingSubscription, 'status'> }) => boolean> = {
  edit: (p) => OPEN_STATUSES.includes(p.status),
  cash: (p) => OPEN_STATUSES.includes(p.status),
  undoCash: (p) => p.status === 'RECEIVED_IN_CASH',
  refund: (p) => p.status === 'CONFIRMED' || p.status === 'RECEIVED',
  cancel: (p) => OPEN_STATUSES.includes(p.status),
  restore: (p) => p.status === 'CANCELED' && p.subscription.status === 'ACTIVE',
}

/** As ações que o mês aceita agora (a mesma conferência que cada ação faz antes de chamar o Asaas). */
export function allowedPaymentActions(p: Pick<BillingPayment, 'status'> & { subscription: Pick<BillingSubscription, 'status'> }): PaymentAction[] {
  return (Object.keys(ACTION_RULES) as PaymentAction[]).filter((a) => ACTION_RULES[a](p))
}

async function loadPayment(db: Prisma.TransactionClient | typeof prisma, id: string): Promise<PaymentRow> {
  const row = z.uuid().safeParse(id).success ? await db.billingPayment.findUnique({ where: { id }, include: { subscription: { select: { status: true } }, business: { select: { trialEndsOn: true } } } }) : null
  if (row === null) throw new DomainError('not_found', 'Mensalidade não encontrada.')
  return row
}

/** Recusa do Asaas: o campo que ele apontou, ou o motivo (nossa mensagem, sem texto do provedor); o resto é falha do Asaas. */
function fromGateway(err: unknown): never {
  if (err instanceof IntegrationError) {
    if (err.code === 'rejected') {
      if (err.field === 'dueDate') throw fieldError('dueDate', err.message)
      if (err.field === 'value') throw fieldError('valueCents', err.message)
      throw invalidState(err.message)
    }
    throw gatewayError()
  }
  throw err
}

type Step = {
  /** Texto do erro se o mês não aceita a ação agora; `null` se aceita. Pode lançar o erro do próprio campo. */
  refuse: (p: PaymentRow) => string | null
  call: (creds: AsaasCreds, p: PaymentRow) => Promise<void>
  event: string
  audit: string
  metadata: (p: PaymentRow) => Prisma.InputJsonObject
}

async function run(actor: PlatformAdminActor, paymentId: string, version: number, step: Step, now: Date): Promise<void> {
  await requireActiveAdmin(prisma, actor)
  const creds = await credsOrThrow()
  const first = await loadPayment(prisma, paymentId)
  const refused = step.refuse(first)
  if (refused !== null) throw invalidState(refused)
  if (first.version !== version) throw conflito()
  // Confere de novo sob a trava, antes de chamar o Asaas: o que está velho falha sem tocar nele.
  await prisma.$transaction(async (tx) => {
    await requireActiveAdmin(tx, actor)
    await lockKeyRaw(tx, first.businessId, 'billing', first.businessId)
    const fresh = await loadPayment(tx, paymentId)
    const again = step.refuse(fresh)
    if (again !== null) throw invalidState(again)
    if (fresh.version !== version) throw conflito()
  })
  try {
    await step.call(creds, first)
  } catch (err) {
    return fromGateway(err)
  }
  // O Asaas já mudou: nada daqui para a frente vai ao admin (o admin foi conferido antes da chamada). Se a gravação falhar, a
  // conciliação diária traz o estado; se só o processamento falhar, o evento fica pendente e o processador o retoma.
  try {
    const eventId = await prisma.$transaction(async (tx) => {
      await lockKeyRaw(tx, first.businessId, 'billing', first.businessId)
      await auditPlatform(tx, actor, { businessId: first.businessId, action: step.audit, targetType: 'billing_payment', targetId: first.id, metadata: step.metadata(first) })
      return recordSyntheticEvent(tx, { type: step.event, paymentId: first.asaasPaymentId }, now)
    })
    await processEvent(eventId)
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', event: 'billing_payment_action_record_failed', error: err instanceof Error ? err.name : 'unknown' }))
  }
}

/** Altera o vencimento (empurrado para o dia útil, nunca antes do fim do teste grátis) e/ou o valor de um mês em aberto. */
export async function updatePaymentDueOrValue(
  actor: PlatformAdminActor,
  paymentId: string,
  input: { dueDate?: string; valueCents?: number; version: number },
  now: Date,
): Promise<{ notice: string | null }> {
  assertPlatformAdmin(actor)
  const i = parse(updateSchema, input)
  if (i.dueDate === undefined && i.valueCents === undefined) throw fieldError('dueDate', 'Informe o novo vencimento ou o novo valor.')
  if (i.dueDate !== undefined && i.dueDate < todayIn(PLATFORM_TIME_ZONE, now)) throw fieldError('dueDate', 'O vencimento não pode ser no passado.')
  const adjusted = i.dueDate === undefined ? null : adjustDueDate(i.dueDate).date
  await run(
    actor,
    paymentId,
    i.version,
    {
      refuse: (p) => {
        if (!ACTION_RULES.edit(p)) return 'Só uma mensalidade em aberto pode ser alterada.'
        if (i.dueDate !== undefined) checkTrial(p.business.trialEndsOn, i.dueDate, 'dueDate')
        return null
      },
      call: (creds, p) => integrations().asaas.updatePayment(creds, p.asaasPaymentId, { ...(adjusted === null ? {} : { dueDate: adjusted }), ...(i.valueCents === undefined ? {} : { valueCents: i.valueCents }) }),
      event: 'PAYMENT_UPDATED',
      audit: 'billing.payment_updated',
      metadata: (p) => ({
        fromDueDate: dbDateToLocal(p.dueDate),
        fromValueCents: p.valueCents,
        ...(adjusted === null ? {} : { toDueDate: adjusted }),
        ...(i.valueCents === undefined ? {} : { toValueCents: i.valueCents }),
      }),
    },
    now,
  )
  return { notice: i.dueDate === undefined || adjusted === null ? null : dueDateAdjustedNotice(i.dueDate, adjusted) }
}

/** Marca um mês em aberto como recebido em dinheiro (data e valor informados). */
export async function receivePaymentInCash(
  actor: PlatformAdminActor,
  paymentId: string,
  input: { paymentDate: string; valueCents: number; version: number },
  now: Date,
): Promise<void> {
  assertPlatformAdmin(actor)
  const i = parse(receiveSchema, input)
  if (i.paymentDate > todayIn(PLATFORM_TIME_ZONE, now)) throw fieldError('paymentDate', 'A data do recebimento não pode ser no futuro.')
  await run(
    actor,
    paymentId,
    i.version,
    {
      refuse: (p) => (ACTION_RULES.cash(p) ? null : 'Só uma mensalidade em aberto pode ser marcada como recebida.'),
      call: (creds, p) => integrations().asaas.receiveInCash(creds, p.asaasPaymentId, { paymentDate: i.paymentDate, valueCents: i.valueCents }),
      event: 'PAYMENT_RECEIVED',
      audit: 'billing.payment_received_in_cash',
      metadata: () => ({ paymentDate: i.paymentDate, valueCents: i.valueCents }),
    },
    now,
  )
}

/** Desfaz o recebimento em dinheiro: o mês volta a ficar em aberto. */
export async function undoPaymentInCash(actor: PlatformAdminActor, paymentId: string, input: { version: number }, now: Date): Promise<void> {
  assertPlatformAdmin(actor)
  const i = parse(versionOnlySchema, input)
  await run(
    actor,
    paymentId,
    i.version,
    {
      refuse: (p) => (ACTION_RULES.undoCash(p) ? null : 'Só um recebimento em dinheiro pode ser desfeito.'),
      call: (creds, p) => integrations().asaas.undoReceiveInCash(creds, p.asaasPaymentId),
      event: 'PAYMENT_RECEIVED_IN_CASH_UNDONE',
      audit: 'billing.payment_cash_undone',
      metadata: (p) => ({ valueCents: p.valueCents }),
    },
    now,
  )
}

/** Estorna um mês pago pelo Asaas. O estorno é assíncrono: o estado final chega pelo webhook. */
export async function refundPayment(actor: PlatformAdminActor, paymentId: string, input: { version: number }, now: Date): Promise<void> {
  assertPlatformAdmin(actor)
  const i = parse(versionOnlySchema, input)
  await run(
    actor,
    paymentId,
    i.version,
    {
      refuse: (p) => {
        if (p.status === 'RECEIVED_IN_CASH') return 'Recebimento em dinheiro não tem estorno: desfaça o recebimento.'
        return ACTION_RULES.refund(p) ? null : 'Só uma mensalidade paga pelo Asaas pode ser estornada.'
      },
      call: (creds, p) => integrations().asaas.refundPayment(creds, p.asaasPaymentId),
      event: 'PAYMENT_UPDATED',
      audit: 'billing.payment_refunded',
      metadata: (p) => ({ valueCents: p.valueCents }),
    },
    now,
  )
}

/** Cancela um mês em aberto (o histórico fica). */
export async function cancelPayment(actor: PlatformAdminActor, paymentId: string, input: { version: number }, now: Date): Promise<void> {
  assertPlatformAdmin(actor)
  const i = parse(versionOnlySchema, input)
  await run(
    actor,
    paymentId,
    i.version,
    {
      refuse: (p) => (ACTION_RULES.cancel(p) ? null : 'Só uma mensalidade em aberto pode ser cancelada.'),
      call: (creds, p) => integrations().asaas.deletePayment(creds, p.asaasPaymentId),
      event: 'PAYMENT_DELETED',
      audit: 'billing.payment_canceled',
      metadata: (p) => ({ valueCents: p.valueCents, dueDate: dbDateToLocal(p.dueDate) }),
    },
    now,
  )
}

/** Restaura um mês cancelado de uma mensalidade ainda ativa. */
export async function restorePayment(actor: PlatformAdminActor, paymentId: string, input: { version: number }, now: Date): Promise<void> {
  assertPlatformAdmin(actor)
  const i = parse(versionOnlySchema, input)
  await run(
    actor,
    paymentId,
    i.version,
    {
      refuse: (p) => {
        if (p.status !== 'CANCELED') return 'Só uma mensalidade cancelada pode ser restaurada.'
        return ACTION_RULES.restore(p) ? null : 'Esta mensalidade é de uma assinatura cancelada e não pode ser restaurada.'
      },
      call: (creds, p) => integrations().asaas.restorePayment(creds, p.asaasPaymentId),
      event: 'PAYMENT_RESTORED',
      audit: 'billing.payment_restored',
      metadata: (p) => ({ valueCents: p.valueCents, dueDate: dbDateToLocal(p.dueDate) }),
    },
    now,
  )
}
