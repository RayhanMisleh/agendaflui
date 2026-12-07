import { describe, expect, it } from 'vitest'
import {
  adjustDueDate,
  dueDateAdjustedNotice,
  isBusinessDay,
  nationalHolidays,
  nextBusinessDay,
  previousBusinessDay,
} from '@/server/time'

describe('nationalHolidays', () => {
  it('2027 traz fixos, Carnaval, Sexta-Feira Santa, Corpus Christi e Consciência Negra', () => {
    const h = nationalHolidays(2027)
    for (const d of ['2027-01-01', '2027-02-08', '2027-02-09', '2027-03-26', '2027-05-27', '2027-11-20']) {
      expect(h).toContain(d)
    }
  })

  it('Consciência Negra só vale a partir de 2024', () => {
    expect(nationalHolidays(2023)).not.toContain('2023-11-20')
    expect(nationalHolidays(2024)).toContain('2024-11-20')
  })

  it('Páscoa de anos conhecidos', () => {
    expect(nationalHolidays(2026)).toContain('2026-04-03')
    expect(nationalHolidays(2024)).toContain('2024-03-29')
  })
})

describe('dias úteis', () => {
  it('fim de semana e feriado não são úteis', () => {
    expect(isBusinessDay('2027-01-02')).toBe(false)
    expect(isBusinessDay('2027-01-03')).toBe(false)
    expect(isBusinessDay('2027-02-09')).toBe(false)
    expect(isBusinessDay('2027-01-04')).toBe(true)
  })

  it('o próprio dia, quando já é útil', () => {
    expect(nextBusinessDay('2027-01-04')).toBe('2027-01-04')
    expect(previousBusinessDay('2027-01-04')).toBe('2027-01-04')
  })

  it('previousBusinessDay pula domingo e feriado', () => {
    expect(previousBusinessDay('2027-01-03')).toBe('2026-12-31')
  })

  it('adjustDueDate empurra para o próximo dia útil', () => {
    expect(adjustDueDate('2027-01-02')).toEqual({ date: '2027-01-04', adjusted: true })
    expect(adjustDueDate('2027-02-08')).toEqual({ date: '2027-02-10', adjusted: true })
    expect(adjustDueDate('2027-01-04')).toEqual({ date: '2027-01-04', adjusted: false })
  })

  it('rejeita data inválida', () => {
    expect(() => adjustDueDate('2027-13-40')).toThrow()
  })
})

describe('dueDateAdjustedNotice', () => {
  it('descreve o dia ajustado', () => {
    expect(dueDateAdjustedNotice('2027-01-02', '2027-01-04')).toBe('Vencimento ajustado para segunda, 04/01/2027 (dia útil).')
    expect(dueDateAdjustedNotice('2027-02-08', '2027-02-10')).toBe('Vencimento ajustado para quarta, 10/02/2027 (dia útil).')
  })

  it('null quando nada mudou', () => {
    expect(dueDateAdjustedNotice('2027-01-04', '2027-01-04')).toBeNull()
  })
})
