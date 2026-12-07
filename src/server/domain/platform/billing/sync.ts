import 'server-only'
import { prisma } from '@/server/db/client'
import type { BillingMethod, BillingPayment, BillingSubscription, Prisma } from '@/server/db/generated/client'
import { lockKeyRaw } from '@/server/db/tenant'
import { integrations, IntegrationError, type AsaasCreds, type AsaasPayment } from '@/server/integrations'
import { adjustDueDate, dbDateToLocal, localToDbDate, todayIn } from '@/server/time'
import { DEFAULT_REMINDER_STEPS, beforeCreationSteps, reminderStepsSchema, type ReminderStepConfig } from './reminders'
import { isPaid, localStatusFromAsaas } from './status'

/*
 * Aplica ao banco local o estado que o Asaas tem agora. Todo estado vem de uma consulta à API (nunca do corpo do webhook): a
 * leitura inteira é o estado completo e atual, então aplicar sempre a mais nova dispensa ranque de status e desfaz reversões.
 * Ordem de cada leitura: anota `t0` (o `now` recebido), consulta fora da transação, trava `billing` da loja, descarta se uma
 * leitura mais nova (`stateFetchedAt > t0`) já foi aplicada, senão grava tudo e `stateFetchedAt = t0`.
 */

const PLATFORM_TIME_ZONE = 'America/Sao_Paulo'

type Tx = Prisma.TransactionClient
type Opts = { creds: AsaasCreds; now: Date; eventType: string | null }

export type ApplyPaymentResult = 'applied' | 'stale' | 'unknown' | 'pending'

function methodOf(type: AsaasPayment['billingType']): BillingMethod | null {
  return type === 'PIX' || type === 'BOLETO' ? type : null
}

function reminderSteps(raw: unknown): ReminderStepConfig[] {
  const r = reminderStepsSchema.safeParse(raw)
  return r.success && r.data.length > 0 ? r.data : DEFAULT_REMINDER_STEPS
}

/**
 * `PUT` do vencimento para o dia útil, só se for diferente (idempotente). Erro 400 do Asaas é engolido e registrado: o mês
 * não cai por isso e a conciliação tenta de novo. Devolve o vencimento que o Asaas tem depois da chamada e se está em dia útil.
 */
async function adjustInAsaas(creds: AsaasCreds, p: AsaasPayment): Promise<{ dueDate: string; ok: boolean }> {
  const wanted = adjustDueDate(p.dueDate)
  if (!wanted.adjusted) return { dueDate: p.dueDate, ok: true }
  try {
    await integrations().asaas.updatePayment(creds, p.id, { dueDate: wanted.date })
    return { dueDate: wanted.date, ok: true }
  } catch (err) {
    if (err instanceof IntegrationError && err.code === 'rejected') {
      console.warn(JSON.stringify({ level: 'warn', event: 'billing_due_date_adjust_rejected' }))
      return { dueDate: p.dueDate, ok: false }
    }
    throw err
  }
}

/** Leva o vencimento do pagamento no Asaas para um dia útil. `false`: o Asaas recusou o ajuste (a conciliação tenta de novo). */
export async function ensureBusinessDay(paymentId: string, o: { creds: AsaasCreds; now: Date }): Promise<boolean> {
  const p = await integrations().asaas.getPayment(o.creds, paymentId)
  if (p.deleted) return true
  const { dueDate, ok } = await adjustInAsaas(o.creds, p)
  if (ok && dueDate !== p.dueDate) {
    await prisma.billingPayment.updateMany({
      where: { asaasPaymentId: paymentId },
      data: { dueDate: localToDbDate(dueDate), pixPayload: null, pixExpiresAt: null, identificationField: null },
    })
  }
  return ok
}

/** Grava a leitura inteira numa linha existente (já sob a trava). */
async function updateRow(tx: Tx, row: BillingPayment, p: AsaasPayment, t0: Date): Promise<'applied' | 'stale'> {
  if (row.stateFetchedAt !== null && row.stateFetchedAt > t0) return 'stale'
  const status = localStatusFromAsaas({ status: p.status, deleted: p.deleted, valueCents: p.valueCents, refundedCents: p.refundedCents }) ?? row.status
  const changed = p.valueCents !== row.valueCents || p.dueDate !== dbDateToLocal(row.dueDate)
  const paidAt = isPaid(status) ? (row.paidAt ?? t0) : null
  await tx.billingPayment.update({
    where: { id: row.id },
    data: {
      status,
      valueCents: p.valueCents,
      netValueCents: p.netValueCents,
      dueDate: localToDbDate(p.dueDate),
      billingType: methodOf(p.billingType) ?? row.billingType,
      invoiceUrl: p.invoiceUrl,
      bankSlipUrl: p.bankSlipUrl,
      paidAt,
      stateFetchedAt: t0,
      version: { increment: 1 },
      ...(changed ? { pixPayload: null, pixExpiresAt: null, identificationField: null } : {}),
    },
  })
  return 'applied'
}

/** Mês novo de assinatura conhecida (já sob a trava): cria a linha e pula as etapas de lembrete cujo dia já passou. */
async function createRow(tx: Tx, sub: BillingSubscription, p: AsaasPayment, o: { dueDate: string; now: Date }): Promise<void> {
  const status = localStatusFromAsaas({ status: p.status, deleted: p.deleted, valueCents: p.valueCents, refundedCents: p.refundedCents }) ?? 'PENDING'
  const row = await tx.billingPayment.create({
    data: {
      businessId: sub.businessId,
      subscriptionId: sub.id,
      asaasPaymentId: p.id,
      dueDate: localToDbDate(o.dueDate),
      originalDueDate: localToDbDate(p.originalDueDate ?? p.dueDate),
      valueCents: p.valueCents,
      netValueCents: p.netValueCents,
      status,
      billingType: methodOf(p.billingType) ?? (sub.method === 'PIX' ? 'PIX' : 'BOLETO'),
      invoiceUrl: p.invoiceUrl,
      bankSlipUrl: p.bankSlipUrl,
      paidAt: isPaid(status) ? o.now : null,
      stateFetchedAt: o.now,
    },
  })
  const settings = await tx.billingSettings.findUnique({ where: { id: 1 }, select: { reminderSteps: true } })
  const skipped = beforeCreationSteps(reminderSteps(settings?.reminderSteps), o.dueDate, todayIn(PLATFORM_TIME_ZONE, o.now))
  if (skipped.length > 0) {
    await tx.billingReminder.createMany({
      data: skipped.map((step) => ({ paymentId: row.id, businessId: sub.businessId, step, status: 'SKIPPED' as const, skipReason: 'before_creation' })),
      skipDuplicates: true,
    })
  }
}

/**
 * Consulta o pagamento no Asaas e aplica. Falha do gateway sobe como `IntegrationError` (quem chama deixa o evento pendente).
 * Pagamento desconhecido: de assinatura local `ACTIVE`, entra como mês novo (com o ajuste de dia útil no Asaas); de assinatura
 * ainda `CREATING` da mesma loja, fica `pending` (a ativação ainda não gravou o id); o resto é `unknown` (cobrança avulsa).
 */
export async function applyPayment(asaasPaymentId: string, o: Opts): Promise<ApplyPaymentResult> {
  const t0 = o.now
  const p = await integrations().asaas.getPayment(o.creds, asaasPaymentId)

  const known = await prisma.billingPayment.findUnique({ where: { asaasPaymentId }, select: { businessId: true } })
  if (known !== null) {
    return prisma.$transaction(async (tx) => {
      await lockKeyRaw(tx, known.businessId, 'billing', known.businessId)
      const row = await tx.billingPayment.findUnique({ where: { asaasPaymentId } })
      return row === null ? 'unknown' : updateRow(tx, row, p, t0)
    })
  }

  if (p.subscriptionId === null) return 'unknown'
  const sub = await prisma.billingSubscription.findUnique({ where: { asaasSubscriptionId: p.subscriptionId } })
  if (sub === null) {
    const customer = await prisma.billingCustomer.findUnique({ where: { asaasCustomerId: p.customerId }, select: { businessId: true } })
    if (customer === null) return 'unknown'
    const creating = await prisma.billingSubscription.findFirst({ where: { businessId: customer.businessId, status: 'CREATING' }, select: { id: true } })
    if (creating === null) return 'unknown'
    console.warn(JSON.stringify({ level: 'warn', event: 'billing_payment_pending_activation', eventType: o.eventType }))
    return 'pending'
  }
  if (sub.status !== 'ACTIVE') return 'unknown'

  const { dueDate } = await adjustInAsaas(o.creds, p)
  return prisma.$transaction(async (tx) => {
    await lockKeyRaw(tx, sub.businessId, 'billing', sub.businessId)
    const row = await tx.billingPayment.findUnique({ where: { asaasPaymentId } })
    if (row !== null) return updateRow(tx, row, { ...p, dueDate }, t0)
    const current = await tx.billingSubscription.findUnique({ where: { id: sub.id } })
    if (current === null || current.status !== 'ACTIVE') return 'unknown'
    await createRow(tx, current, p, { dueDate, now: t0 })
    return 'applied'
  })
}

/**
 * `SUBSCRIPTION_UPDATED`: lê a assinatura no Asaas e atualiza valor e forma locais (sem mexer em `firstDueDate`);
 * `INACTIVATED` e `DELETED`: assinatura local `CANCELED`.
 */
export async function applySubscription(asaasSubscriptionId: string, o: Opts): Promise<'applied' | 'unknown'> {
  const sub = await prisma.billingSubscription.findUnique({ where: { asaasSubscriptionId } })
  if (sub === null) return 'unknown'
  const cancel = o.eventType === 'SUBSCRIPTION_INACTIVATED' || o.eventType === 'SUBSCRIPTION_DELETED'
  const remote = cancel ? null : await integrations().asaas.getSubscription(o.creds, asaasSubscriptionId)
  return prisma.$transaction(async (tx) => {
    await lockKeyRaw(tx, sub.businessId, 'billing', sub.businessId)
    const current = await tx.billingSubscription.findUnique({ where: { id: sub.id } })
    if (current === null) return 'unknown'
    if (cancel || remote?.deleted === true) {
      if (current.status !== 'CANCELED') {
        await tx.billingSubscription.update({ where: { id: sub.id }, data: { status: 'CANCELED', canceledAt: o.now, version: { increment: 1 } } })
      }
      return 'applied'
    }
    if (remote === null) return 'applied'
    // O boleto do Asaas traz o QR PIX: `PIX_BOLETO` local não é rebaixado para `BOLETO`.
    const method: BillingMethod = remote.billingType === 'BOLETO' && current.method === 'PIX_BOLETO' ? 'PIX_BOLETO' : remote.billingType
    await tx.billingSubscription.update({ where: { id: sub.id }, data: { valueCents: remote.valueCents, method, version: { increment: 1 } } })
    return 'applied'
  })
}
