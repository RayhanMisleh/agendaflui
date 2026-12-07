import { addDays, isLocalDate, weekdayOf, type Weekday } from './index'

/**
 * Dias úteis do calendário bancário brasileiro. Tudo sobre datas locais 'AAAA-MM-DD', sem fuso e sem `Date`.
 */

const FIXED_HOLIDAYS = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '12-25']

/** Procura de dia útil nunca passa de duas semanas: o maior bloco de folgas seguidas é bem menor. */
const MAX_SEARCH_DAYS = 15

const WEEKDAY_NAMES: Record<Weekday, string> = {
  SUNDAY: 'domingo',
  MONDAY: 'segunda',
  TUESDAY: 'terça',
  WEDNESDAY: 'quarta',
  THURSDAY: 'quinta',
  FRIDAY: 'sexta',
  SATURDAY: 'sábado',
}

/** Domingo de Páscoa (calendário gregoriano, algoritmo anônimo de Meeus/Jones/Butcher). */
function easterSunday(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * Feriados em que os bancos não compensam: os nacionais fixos, Carnaval (segunda e terça), Sexta-Feira Santa e
 * Corpus Christi. Consciência Negra (20/11) é nacional a partir de 2024.
 */
export function nationalHolidays(year: number): string[] {
  const fixed = year >= 2024 ? [...FIXED_HOLIDAYS, '11-20'] : FIXED_HOLIDAYS
  const easter = easterSunday(year)
  return [
    ...fixed.map((f) => `${year}-${f}`),
    addDays(easter, -48),
    addDays(easter, -47),
    addDays(easter, -2),
    addDays(easter, 60),
  ].sort()
}

export function isBusinessDay(date: string): boolean {
  const weekday = weekdayOf(date)
  if (weekday === 'SATURDAY' || weekday === 'SUNDAY') return false
  return !nationalHolidays(Number(date.slice(0, 4))).includes(date)
}

/** O próprio dia, se já for útil. */
export function nextBusinessDay(date: string): string {
  let d = date
  for (let i = 0; i < MAX_SEARCH_DAYS && !isBusinessDay(d); i++) d = addDays(d, 1)
  return d
}

/** O próprio dia, se já for útil. */
export function previousBusinessDay(date: string): string {
  let d = date
  for (let i = 0; i < MAX_SEARCH_DAYS && !isBusinessDay(d); i++) d = addDays(d, -1)
  return d
}

/** Vencimento de cobrança nunca cai em dia não útil: data útil volta ela mesma; senão, o próximo dia útil. */
export function adjustDueDate(date: string): { date: string; adjusted: boolean } {
  const next = nextBusinessDay(date)
  return { date: next, adjusted: next !== date }
}

/** `Vencimento ajustado para segunda, 04/01/2027 (dia útil).`; `null` quando as datas são iguais. */
export function dueDateAdjustedNotice(original: string, adjusted: string): string | null {
  if (original === adjusted) return null
  if (!isLocalDate(adjusted)) throw new RangeError(`Data inválida: ${adjusted}`)
  const [y, m, d] = adjusted.split('-')
  return `Vencimento ajustado para ${WEEKDAY_NAMES[weekdayOf(adjusted)]}, ${d}/${m}/${y} (dia útil).`
}
