import { describe, expect, it } from 'vitest'
import { centsToReais, fineInterestText, reaisToCents } from '@/server/domain/platform/billing/money'

describe('reais ↔ centavos (por texto, nunca por float)', () => {
  it.each([
    ['890.5', 89050],
    ['0.29', 29],
    ['0.1', 10],
    ['1234', 123400],
    ['10.005', 1001],
    ['10.004', 1000],
    [149.9, 14990],
    [890.5, 89050],
    [0.1 + 0.2, 30],
  ])('%s → %s', (input, expected) => {
    expect(reaisToCents(input)).toBe(expected)
  })

  it('rejeita negativo, não finito e o que não é valor', () => {
    for (const bad of [-1.5, '-1.5', Number.NaN, Number.POSITIVE_INFINITY, 'abc', '', 1e21]) {
      expect(() => reaisToCents(bad)).toThrow(RangeError)
    }
  })

  it('centavos voltam para reais sem sobra de ponto flutuante', () => {
    expect(centsToReais(14990)).toBe(149.9)
    expect(centsToReais(89050)).toBe(890.5)
    expect(centsToReais(5)).toBe(0.05)
    expect(reaisToCents(centsToReais(29))).toBe(29)
  })

  it('rejeita centavos negativos ou fracionados', () => {
    expect(() => centsToReais(-1)).toThrow(RangeError)
    expect(() => centsToReais(1.5)).toThrow(RangeError)
  })
})

describe('fineInterestText', () => {
  it('descreve multa e juros', () => {
    expect(fineInterestText(200, 100)).toBe('Após o vencimento: multa de 2% e juros de 1% ao mês.')
    expect(fineInterestText(200, 150)).toBe('Após o vencimento: multa de 2% e juros de 1,5% ao mês.')
    expect(fineInterestText(200, 0)).toBe('Após o vencimento: multa de 2%.')
    expect(fineInterestText(0, 100)).toBe('Após o vencimento: juros de 1% ao mês.')
    expect(fineInterestText(0, 0)).toBe('')
  })
})
