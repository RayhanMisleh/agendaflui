import type { BillingPaymentStatus, BillingReminderStep } from '@/server/db/generated/client'
import { z } from '@/server/domain/errors'
import { addDays, nextBusinessDay, previousBusinessDay } from '@/server/time'
import { validateTemplate } from './messages'
import { isOpen, isPaid } from './status'

export type ReminderStepConfig = {
  step: BillingReminderStep
  enabled: boolean
  days: number | null
  text: string
}

/** Ordem da régua; `PAID` é por evento, as demais são por tempo. */
const STEP_ORDER: readonly BillingReminderStep[] = ['BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3', 'PAID']
const TIME_STEPS: readonly BillingReminderStep[] = STEP_ORDER.filter((s) => s !== 'PAID')
const DAYS_STEPS: readonly BillingReminderStep[] = ['BEFORE', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3']
const PAID_WINDOW_DAYS = 7

export const DEFAULT_REMINDER_STEPS: ReminderStepConfig[] = [
  {
    step: 'BEFORE',
    enabled: true,
    days: 3,
    text: 'Olá, {nome}. Passando para lembrar que a mensalidade da {loja} ({mes}), de {valor}, vence em {vencimento}.\n\nPara pagar: {link}\n\nSe já pagou, desconsidere esta mensagem.',
  },
  {
    step: 'DUE_TODAY',
    enabled: true,
    days: null,
    text: 'Olá, {nome}. A mensalidade da {loja} ({mes}), de {valor}, vence hoje.\n\nPara pagar: {link}\n\nSe já pagou, desconsidere esta mensagem.',
  },
  {
    step: 'OVERDUE_1',
    enabled: true,
    days: 1,
    text: 'Olá, {nome}. Não identificamos o pagamento da mensalidade da {loja} ({mes}), de {valor}, que venceu em {vencimento}.\n\nPara regularizar: {link}\n\nSe já pagou, desconsidere esta mensagem.',
  },
  {
    step: 'OVERDUE_2',
    enabled: true,
    days: 5,
    text: 'Olá, {nome}. A mensalidade da {loja} ({mes}), de {valor}, está em atraso há {dias_atraso} dias. {multa_juros}\n\nPara regularizar: {link}\n\nSe houver algum problema, responda esta mensagem para combinarmos uma solução.',
  },
  {
    step: 'OVERDUE_3',
    enabled: true,
    days: 10,
    text: 'Olá, {nome}. Este é o último aviso: a mensalidade da {loja} ({mes}), de {valor}, está em atraso há {dias_atraso} dias e o acesso pode ser suspenso. {multa_juros}\n\nPara regularizar: {link}\n\nSe houver algum problema, responda esta mensagem.',
  },
  {
    step: 'PAID',
    enabled: true,
    days: null,
    text: 'Olá, {nome}. Recebemos o pagamento de {valor} da mensalidade da {loja} ({mes}). Obrigado!',
  },
]

const stepSchema = z.object({
  step: z.enum(['BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3', 'PAID']),
  enabled: z.boolean(),
  days: z.number().int().nullable(),
  text: z.string().min(1, 'Escreva o texto da mensagem.').max(1000, 'O texto passa de 1000 caracteres.'),
})

export const reminderStepsSchema = z.array(stepSchema).superRefine((steps, ctx) => {
  const seen = new Set<string>()
  steps.forEach((s, i) => {
    if (seen.has(s.step)) ctx.addIssue({ code: 'custom', path: [i, 'step'], message: 'Etapa repetida.' })
    seen.add(s.step)
    if (DAYS_STEPS.includes(s.step)) {
      if (s.days === null || s.days < 1 || s.days > 30) {
        ctx.addIssue({ code: 'custom', path: [i, 'days'], message: 'Informe de 1 a 30 dias.' })
      }
    } else if (s.days !== null) {
      ctx.addIssue({ code: 'custom', path: [i, 'days'], message: 'Esta etapa não usa dias.' })
    }
    const error = validateTemplate(s.text)
    if (error) ctx.addIssue({ code: 'custom', path: [i, 'text'], message: error })
  })
  if (steps.length !== STEP_ORDER.length || STEP_ORDER.some((s) => !seen.has(s))) {
    ctx.addIssue({ code: 'custom', message: 'A régua precisa ter as 6 etapas, uma vez cada.' })
    return
  }
  const days = (step: BillingReminderStep): number => steps.find((s) => s.step === step)?.days ?? 0
  if (!(days('OVERDUE_1') < days('OVERDUE_2') && days('OVERDUE_2') < days('OVERDUE_3'))) {
    ctx.addIssue({ code: 'custom', message: 'Os dias de atraso devem aumentar de uma etapa para a seguinte.' })
  }
})

/** Dia em que a etapa por tempo fica devida; `null` para `PAID` (por evento). */
export function stepTargetDate(step: BillingReminderStep, dueDate: string, days: number | null): string | null {
  switch (step) {
    case 'PAID':
      return null
    case 'DUE_TODAY':
      return dueDate
    case 'BEFORE':
      return previousBusinessDay(addDays(dueDate, -(days ?? 0)))
    default:
      return nextBusinessDay(addDays(dueDate, days ?? 0))
  }
}

function timeTargets(steps: ReminderStepConfig[], dueDate: string): { step: BillingReminderStep; date: string }[] {
  const out: { step: BillingReminderStep; date: string }[] = []
  for (const s of steps) {
    if (!s.enabled || !TIME_STEPS.includes(s.step)) continue
    const date = stepTargetDate(s.step, dueDate, s.days)
    if (date) out.push({ step: s.step, date })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || STEP_ORDER.indexOf(a.step) - STEP_ORDER.indexOf(b.step))
}

/**
 * A etapa que aparece em "Para cobrar hoje" (spec §7): entre as por tempo devidas e não marcadas, só a mais recente;
 * as anteriores vão em `superseded`. Etapa por tempo não expira; a de pagamento vale até 7 dias depois de pago.
 */
export function dueReminder(i: {
  steps: ReminderStepConfig[]
  dueDate: string
  createdDay: string
  today: string
  status: BillingPaymentStatus
  paidDay: string | null
  done: BillingReminderStep[]
}): { step: BillingReminderStep; superseded: BillingReminderStep[] } | null {
  if (isPaid(i.status)) {
    const paid = i.steps.find((s) => s.step === 'PAID')
    if (paid?.enabled && i.paidDay !== null && i.today <= addDays(i.paidDay, PAID_WINDOW_DAYS) && !i.done.includes('PAID')) {
      return { step: 'PAID', superseded: [] }
    }
    return null
  }
  if (!isOpen(i.status)) return null
  const due = timeTargets(i.steps, i.dueDate).filter(
    (t) => t.date >= i.createdDay && t.date <= i.today && !i.done.includes(t.step),
  )
  const latest = due[due.length - 1]
  if (!latest) return null
  return { step: latest.step, superseded: due.slice(0, -1).map((t) => t.step) }
}

/** Etapas por tempo ligadas cujo dia-alvo já tinha passado quando o mês nasceu (`SKIPPED/before_creation`). */
export function beforeCreationSteps(
  steps: ReminderStepConfig[],
  dueDate: string,
  createdDay: string,
): BillingReminderStep[] {
  return timeTargets(steps, dueDate)
    .filter((t) => t.date < createdDay)
    .map((t) => t.step)
}

/** Etapas por tempo ainda por vir (alvo de hoje em diante), com a data, para a aba da loja. */
export function upcomingReminders(
  steps: ReminderStepConfig[],
  dueDate: string,
  today: string,
  done: BillingReminderStep[],
): { step: BillingReminderStep; date: string }[] {
  return timeTargets(steps, dueDate).filter((t) => t.date >= today && !done.includes(t.step))
}
