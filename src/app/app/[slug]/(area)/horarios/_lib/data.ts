import { formatLongDate } from '@/shared/local-date-pt'

/**
 * A data de um horário no detalhe: "segunda-feira, 8 de dezembro"; de outro ano que não o de `hoje` (a data local da loja),
 * com o ano no fim, para um atendimento antigo não parecer deste ano.
 */
export function dataDoHorario(data: string, hoje: string): string {
  const longa = formatLongDate(data)
  const ano = data.slice(0, 4)
  return ano === hoje.slice(0, 4) ? longa : `${longa} de ${ano}`
}
