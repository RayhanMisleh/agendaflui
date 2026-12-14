import { labelOfMinute } from '@/ui/components'
import { shiftDate } from '@/shared/local-date-pt'

const DIA = 1440

/** Minutos de um `HH:mm`; `24:00` (o fim do dia) vale 1440. */
export const minutoDe = (hhmm: string): number => {
  const [h, m] = hhmm.split(':')
  return Number(h) * 60 + Number(m)
}

/** As horas escolhíveis, de passo em passo (o passo da grade); o valor que já está escolhido entra mesmo fora do passo. */
export function opcoesDeHora(step: number, de: number, ate: number, atual: number): number[] {
  const lista = new Set<number>([atual])
  for (let m = Math.ceil(de / step) * step; m <= ate; m += step) lista.add(m)
  return [...lista].filter((m) => m >= de && m <= ate).sort((a, b) => a - b)
}

/** Os quatro campos que a ação pede: dia inteiro vai de 00:00 a 00:00 do dia seguinte, e o fim às 24:00 também. */
export function camposDoBloqueio(dia: string, inteiro: boolean, inicio: number, fim: number) {
  const ini = inteiro ? 0 : inicio
  const fi = inteiro ? DIA : fim
  return { startDate: dia, startTime: labelOfMinute(ini), endDate: fi >= DIA ? shiftDate(dia, 1) : dia, endTime: fi >= DIA ? '00:00' : labelOfMinute(fi) }
}
