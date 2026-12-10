/**
 * O Asaas fala em reais decimais; o sistema, em centavos inteiros. A conversão é por texto, nunca por aritmética de
 * ponto flutuante: `reaisToCents('0.29')` é 29, não 28,999…
 */

/**
 * Reais (texto ou número do JSON do gateway) → centavos inteiros. Mais de duas casas arredondam meio-para-cima no
 * terceiro dígito. Lança `RangeError` para valor negativo, não finito ou que não seja decimal.
 */
export function reaisToCents(value: number | string): number {
  const text = typeof value === 'number' ? (Number.isFinite(value) ? value.toFixed(2) : '') : value.trim()
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text)
  if (!m || m[1]) throw new RangeError(`Valor em reais inválido: ${String(value)}`)
  const fraction = (m[3] ?? '').padEnd(3, '0')
  let cents = Number(m[2]) * 100 + Number(fraction.slice(0, 2))
  if (Number(fraction.charAt(2)) >= 5) cents += 1
  if (!Number.isSafeInteger(cents)) throw new RangeError(`Valor em reais grande demais: ${String(value)}`)
  return cents
}

/** Centavos → reais para o corpo de uma requisição ao Asaas (`14990` → `149.9`). */
export function centsToReais(cents: number): number {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError(`Centavos inválidos: ${String(cents)}`)
  return Number(`${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`)
}

function percent(bp: number): string {
  return `${String(bp / 100).replace('.', ',')}%`
}

/** Texto de multa e juros para a página de pagamento; vazio se ambos forem 0. */
export function fineInterestText(fineBp: number, interestMonthBp: number): string {
  const parts: string[] = []
  if (fineBp > 0) parts.push(`multa de ${percent(fineBp)}`)
  if (interestMonthBp > 0) parts.push(`juros de ${percent(interestMonthBp)} ao mês`)
  return parts.length === 0 ? '' : `Após o vencimento: ${parts.join(' e ')}.`
}
