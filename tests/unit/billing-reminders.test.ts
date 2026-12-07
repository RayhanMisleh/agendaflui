import { describe, expect, it } from 'vitest'
import {
  beforeCreationSteps,
  DEFAULT_REMINDER_STEPS,
  dueReminder,
  reminderStepsSchema,
  stepTargetDate,
  upcomingReminders,
} from '@/server/domain/platform/billing/reminders'
import type { BillingReminderStep } from '@/server/db/generated/client'

const steps = DEFAULT_REMINDER_STEPS
const base = { steps, dueDate: '2027-03-10', createdDay: '2027-02-01', status: 'PENDING' as const, paidDay: null }
const all: BillingReminderStep[] = ['BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3']

describe('régua', () => {
  it('tem textos padrão válidos', () => {
    expect(reminderStepsSchema.safeParse(DEFAULT_REMINDER_STEPS).success).toBe(true)
    expect(DEFAULT_REMINDER_STEPS.map((s) => s.days)).toEqual([3, null, 1, 5, 10, null])
  })

  it('calcula o dia-alvo com dias úteis', () => {
    expect(stepTargetDate('BEFORE', '2027-03-10', 3)).toBe('2027-03-05')
    expect(stepTargetDate('DUE_TODAY', '2027-03-10', null)).toBe('2027-03-10')
    expect(stepTargetDate('OVERDUE_2', '2027-03-10', 5)).toBe('2027-03-15')
    expect(stepTargetDate('OVERDUE_1', '2027-03-12', 1)).toBe('2027-03-15')
    expect(stepTargetDate('PAID', '2027-03-10', null)).toBeNull()
  })

  it('só a mais recente devida aparece, com as anteriores superadas', () => {
    expect(dueReminder({ ...base, today: '2027-03-04', done: [] })).toBeNull()
    expect(dueReminder({ ...base, today: '2027-03-05', done: [] })).toEqual({ step: 'BEFORE', superseded: [] })
    expect(dueReminder({ ...base, today: '2027-03-10', done: [] })).toEqual({
      step: 'DUE_TODAY',
      superseded: ['BEFORE'],
    })
    expect(dueReminder({ ...base, today: '2027-03-10', done: ['BEFORE'] })).toEqual({
      step: 'DUE_TODAY',
      superseded: [],
    })
    expect(dueReminder({ ...base, today: '2027-03-16', status: 'OVERDUE', done: [] })).toEqual({
      step: 'OVERDUE_2',
      superseded: ['BEFORE', 'DUE_TODAY', 'OVERDUE_1'],
    })
    expect(dueReminder({ ...base, today: '2027-03-25', status: 'OVERDUE', done: all })).toBeNull()
  })

  it('etapa por tempo não expira no fim do dia', () => {
    expect(dueReminder({ ...base, today: '2027-03-12', done: ['BEFORE', 'DUE_TODAY'] })).toEqual({
      step: 'OVERDUE_1',
      superseded: [],
    })
    expect(dueReminder({ ...base, today: '2027-04-30', status: 'OVERDUE', done: ['BEFORE'] })?.step).toBe('OVERDUE_3')
  })

  it('ignora etapas cujo dia já tinha passado quando o mês nasceu', () => {
    const created = { ...base, createdDay: '2027-03-09' }
    expect(beforeCreationSteps(steps, '2027-03-10', '2027-03-09')).toEqual(['BEFORE'])
    expect(dueReminder({ ...created, today: '2027-03-09', done: [] })).toBeNull()
    expect(dueReminder({ ...created, today: '2027-03-10', done: [] })).toEqual({ step: 'DUE_TODAY', superseded: [] })
  })

  it('etapa desligada nunca aparece', () => {
    const off = steps.map((s) => (s.step === 'BEFORE' ? { ...s, enabled: false } : s))
    expect(dueReminder({ ...base, steps: off, today: '2027-03-05', done: [] })).toBeNull()
    expect(beforeCreationSteps(off, '2027-03-10', '2027-03-09')).toEqual([])
    expect(upcomingReminders(off, '2027-03-10', '2027-03-01', []).map((u) => u.step)).not.toContain('BEFORE')
  })

  it('agradecimento: pago, até 7 dias depois, uma vez', () => {
    const paid = { ...base, status: 'RECEIVED' as const, paidDay: '2027-03-09' }
    expect(dueReminder({ ...paid, today: '2027-03-12', done: [] })).toEqual({ step: 'PAID', superseded: [] })
    expect(dueReminder({ ...paid, today: '2027-03-16', done: [] })).toEqual({ step: 'PAID', superseded: [] })
    expect(dueReminder({ ...paid, today: '2027-03-17', done: [] })).toBeNull()
    expect(dueReminder({ ...paid, today: '2027-03-12', done: ['PAID'] })).toBeNull()
  })

  it('não cobra mês cancelado nem em disputa', () => {
    expect(dueReminder({ ...base, status: 'CANCELED', today: '2027-03-16', done: [] })).toBeNull()
  })

  it('lista os próximos avisos com data', () => {
    expect(upcomingReminders(steps, '2027-03-10', '2027-03-06', ['BEFORE'])).toEqual([
      { step: 'DUE_TODAY', date: '2027-03-10' },
      { step: 'OVERDUE_1', date: '2027-03-11' },
      { step: 'OVERDUE_2', date: '2027-03-15' },
      { step: 'OVERDUE_3', date: '2027-03-22' },
    ])
  })
})

describe('reminderStepsSchema', () => {
  const edit = (step: BillingReminderStep, patch: object) =>
    steps.map((s) => (s.step === step ? { ...s, ...patch } : s))

  it('recusa lista sem PAID', () => {
    expect(reminderStepsSchema.safeParse(steps.filter((s) => s.step !== 'PAID')).success).toBe(false)
  })
  it('recusa etapa repetida', () => {
    expect(reminderStepsSchema.safeParse([...steps.slice(0, 5), steps[0]]).success).toBe(false)
  })
  it('recusa OVERDUE_2 <= OVERDUE_1', () => {
    expect(reminderStepsSchema.safeParse(edit('OVERDUE_2', { days: 1 })).success).toBe(false)
  })
  it('recusa dias fora de 1–30 ou presentes onde não cabem', () => {
    expect(reminderStepsSchema.safeParse(edit('BEFORE', { days: 31 })).success).toBe(false)
    expect(reminderStepsSchema.safeParse(edit('BEFORE', { days: null })).success).toBe(false)
    expect(reminderStepsSchema.safeParse(edit('DUE_TODAY', { days: 1 })).success).toBe(false)
  })
  it('recusa texto vazio, longo ou com variável desconhecida', () => {
    expect(reminderStepsSchema.safeParse(edit('PAID', { text: '' })).success).toBe(false)
    expect(reminderStepsSchema.safeParse(edit('PAID', { text: 'a'.repeat(1001) })).success).toBe(false)
    expect(reminderStepsSchema.safeParse(edit('PAID', { text: 'CPF {cpf}' })).success).toBe(false)
  })
})
