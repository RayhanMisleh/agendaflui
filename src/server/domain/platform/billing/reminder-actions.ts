import 'server-only'
import type { Actor } from '@/server/auth/actor'
import { assertPlatformAdmin, requireActiveAdmin } from '@/server/auth/platform-actor'
import { prisma } from '@/server/db/client'
import type { BillingReminderStep } from '@/server/db/generated/client'
import { lockKeyRaw } from '@/server/db/tenant'
import { auditPlatform } from '@/server/domain/audit'
import { DomainError, parse, z } from '@/server/domain/errors'
import { dbDateToLocal, todayIn } from '@/server/time'
import { dueReminder } from './reminders'
import { invalidState } from './subscriptions'
import { isPaid, OPEN_STATUSES } from './status'
import { reminderSteps } from './sync'

/*
 * "Marcar como enviado" e "Pular" da régua manual (spec 7). A etapa fica gravada uma vez só por mês; quando é a mais recente
 * entre as por tempo já devidas, as anteriores ainda abertas são gravadas `SKIPPED/superseded` junto.
 */

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

const PLATFORM_TIME_ZONE = 'America/Sao_Paulo'

const markSchema = z.strictObject({
  step: z.enum(['BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3', 'PAID'], 'Etapa inválida.'),
  status: z.enum(['SENT', 'SKIPPED'], 'Situação inválida.'),
})

/** Grava a etapa do mês como enviada ou pulada. Repetir não dá erro nem duplica. */
export async function markReminder(
  actor: PlatformAdminActor,
  paymentId: string,
  input: { step: BillingReminderStep; status: 'SENT' | 'SKIPPED' },
  now: Date,
): Promise<void> {
  assertPlatformAdmin(actor)
  const i = parse(markSchema, input)
  const found = z.uuid().safeParse(paymentId).success ? await prisma.billingPayment.findUnique({ where: { id: paymentId }, select: { businessId: true } }) : null
  if (found === null) throw new DomainError('not_found', 'Mensalidade não encontrada.')
  await prisma.$transaction(async (tx) => {
    await requireActiveAdmin(tx, actor)
    await lockKeyRaw(tx, found.businessId, 'billing', found.businessId)
    const payment = await tx.billingPayment.findUnique({ where: { id: paymentId } })
    if (payment === null) throw new DomainError('not_found', 'Mensalidade não encontrada.')
    // A etapa por tempo só vale para mês em aberto e "pago" só para mês pago; etapa futura de mês em aberto pode (mensagem avulsa).
    const fits = i.step === 'PAID' ? isPaid(payment.status) : OPEN_STATUSES.includes(payment.status)
    if (!fits) throw invalidState(i.step === 'PAID' ? 'A etapa de agradecimento só vale para uma mensalidade paga.' : 'Esta etapa só vale para uma mensalidade em aberto.')
    const done = (await tx.billingReminder.findMany({ where: { paymentId }, select: { step: true } })).map((r) => r.step)
    if (done.includes(i.step)) return
    const settings = await tx.billingSettings.findUnique({ where: { id: 1 }, select: { reminderSteps: true } })
    const today = todayIn(PLATFORM_TIME_ZONE, now)
    const due = dueReminder({
      steps: reminderSteps(settings?.reminderSteps),
      dueDate: dbDateToLocal(payment.dueDate),
      createdDay: todayIn(PLATFORM_TIME_ZONE, payment.createdAt),
      today,
      status: payment.status,
      paidDay: isPaid(payment.status) && payment.paidAt !== null ? todayIn(PLATFORM_TIME_ZONE, payment.paidAt) : null,
      done,
    })
    const superseded = due !== null && due.step === i.step ? due.superseded : []
    const base = { paymentId, businessId: payment.businessId, adminId: actor.adminId }
    await tx.billingReminder.createMany({
      data: [
        ...superseded.map((step) => ({ ...base, step, status: 'SKIPPED' as const, skipReason: 'superseded' })),
        { ...base, step: i.step, status: i.status, skipReason: i.status === 'SKIPPED' ? 'manual' : null },
      ],
      skipDuplicates: true,
    })
    await auditPlatform(tx, actor, {
      businessId: payment.businessId,
      action: i.status === 'SENT' ? 'billing.reminder_sent' : 'billing.reminder_skipped',
      targetType: 'billing_payment',
      targetId: payment.id,
      metadata: { step: i.step, superseded },
    })
  })
}
