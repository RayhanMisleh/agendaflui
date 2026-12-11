import { addDays, addMonths, daysBetween, isLocalDate } from '@/server/time'

/*
 * Contas do teste grátis, sobre datas locais (`AAAA-MM-DD`). `trialEndsOn` é o dia em que a cobrança começa: o último dia grátis
 * é a véspera. Sem servidor nem banco: as telas usam as mesmas funções para mostrar as datas na hora.
 */

/** Tamanhos prontos e `date`, em que o admin escolhe o último dia grátis. */
export const TRIAL_PERIODS = ['days7', 'days15', 'month', 'date'] as const
export type TrialPeriod = (typeof TRIAL_PERIODS)[number]

export const TRIAL_MAX_DAYS = 365

const CALENDAR_END = '9999-12-31'

export type TrialView = {
  state: 'active' | 'ended'
  /** O dia em que a cobrança começa. */
  endsOn: string
  lastFreeDay: string
  /** Dias grátis que faltam, contando hoje (0 se acabou). */
  daysLeft: number
}

/** O dia em que a cobrança começa para um período contado a partir de `from`; `null` se a data escolhida não é uma data. */
export function trialEndFor(period: TrialPeriod, lastFreeDay: string, from: string): string | null {
  switch (period) {
    case 'days7':
      return addDays(from, 7)
    case 'days15':
      return addDays(from, 15)
    case 'month':
      return addMonths(from, 1)
    case 'date':
      // O calendário acaba em 9999-12-31: a véspera já passa do limite de 1 ano e `trialProblem` recusa.
      return isLocalDate(lastFreeDay) ? addDays(lastFreeDay < CALENDAR_END ? lastFreeDay : addDays(CALENDAR_END, -1), 1) : null
  }
}

/** Por que o teste não pode ir até esta data, ou `null` se pode. */
export function trialProblem(endsOn: string | null, today: string): string | null {
  if (endsOn === null) return 'Escolha o último dia grátis.'
  const days = daysBetween(today, endsOn)
  if (days < 1) return 'O último dia grátis não pode ser antes de hoje.'
  return days > TRIAL_MAX_DAYS ? 'O teste pode ir até no máximo 1 ano a partir de hoje.' : null
}

export function trialView(endsOn: string, today: string): TrialView {
  const daysLeft = Math.max(0, daysBetween(today, endsOn))
  return { state: daysLeft > 0 ? 'active' : 'ended', endsOn, lastFreeDay: addDays(endsOn, -1), daysLeft }
}

/** Primeiro vencimento que cabe no fim do teste: o próprio dia, ou o dia 1 seguinte quando ele é 29, 30 ou 31. */
export function firstDueDateAfterTrial(endsOn: string): string {
  return Number(endsOn.slice(8, 10)) <= 28 ? endsOn : `${addMonths(endsOn, 1).slice(0, 7)}-01`
}
