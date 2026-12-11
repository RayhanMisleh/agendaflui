import { describe, expect, test } from 'vitest'
import { firstDueDateAfterTrial, trialEndFor, trialProblem, trialView } from '@/server/domain/platform/billing/trial-dates'
import { adjustDueDate } from '@/server/time'

describe('fim do teste', () => {
  test('dias contam hoje: 7 dias a partir de 10/12 são grátis até 16/12', () => {
    expect(trialEndFor('days7', '', '2026-12-10')).toBe('2026-12-17')
    expect(trialEndFor('days15', '', '2026-12-20')).toBe('2027-01-04')
  })
  test('1 mês é de calendário e cai no último dia quando o mês é mais curto', () => {
    expect(trialEndFor('month', '', '2026-12-10')).toBe('2027-01-10')
    expect(trialEndFor('month', '', '2027-01-31')).toBe('2027-02-28')
    expect(trialEndFor('month', '', '2028-01-31')).toBe('2028-02-29')
  })
  test('outro período: a cobrança começa no dia seguinte ao último dia grátis', () => {
    expect(trialEndFor('date', '2026-12-31', '2026-12-10')).toBe('2027-01-01')
    expect(trialEndFor('date', '', '2026-12-10')).toBeNull()
    expect(trialEndFor('date', '2026-02-30', '2026-12-10')).toBeNull()
  })
  test('o último dia do calendário é recusado pelo limite, sem estourar a conta de datas', () => {
    for (const dia of ['9999-12-30', '9999-12-31']) expect(trialProblem(trialEndFor('date', dia, '2026-12-10'), '2026-12-10')).toMatch(/1 ano/)
  })
  test('vai de 1 a 365 dias', () => {
    expect(trialProblem(null, '2026-12-10')).toMatch(/Escolha/)
    expect(trialProblem('2026-12-10', '2026-12-10')).toMatch(/antes de hoje/)
    expect(trialProblem('2026-12-11', '2026-12-10')).toBeNull()
    expect(trialProblem('2027-12-10', '2026-12-10')).toBeNull()
    expect(trialProblem('2027-12-11', '2026-12-10')).toMatch(/1 ano/)
  })
})

test('situação: na véspera falta 1 dia, no dia da cobrança acabou', () => {
  expect(trialView('2027-01-10', '2027-01-09')).toEqual({ state: 'active', endsOn: '2027-01-10', lastFreeDay: '2027-01-09', daysLeft: 1 })
  expect(trialView('2027-01-10', '2027-01-10')).toMatchObject({ state: 'ended', daysLeft: 0 })
})

test('primeiro vencimento: dia 29, 30 e 31 passam para o dia 1, e o dia útil só anda para a frente', () => {
  expect(firstDueDateAfterTrial('2027-01-28')).toBe('2027-01-28')
  expect(firstDueDateAfterTrial('2027-01-29')).toBe('2027-02-01')
  expect(firstDueDateAfterTrial('2026-12-31')).toBe('2027-01-01')
  for (const fim of ['2027-01-10', '2027-01-29', '2027-05-01']) {
    const venc = firstDueDateAfterTrial(fim)
    expect(venc >= fim && adjustDueDate(venc).date >= venc).toBe(true)
  }
})
