import 'server-only'
import type { UnitInput } from '@/server/domain/units/units'
import type { Campos } from './campos'

/** Os campos de texto de uma unidade no formulário (com `prefixo` quando há várias linhas, como no começo da conta). */
export const camposDaUnidade = (prefixo = ''): string[] => ['name', 'addressLine', 'city', 'state', 'postalCode', 'phone'].map((c) => `${prefixo}${c}`)

/** O que o formulário mandou, no formato do domínio (que valida tudo). */
export function entradaDaUnidade(v: Campos, prefixo = ''): UnitInput {
  const c = (n: string): string => v[`${prefixo}${n}`] ?? ''
  return { name: c('name'), addressLine: c('addressLine'), city: c('city'), state: c('state'), postalCode: c('postalCode'), phone: c('phone') }
}

/** Sobe ou desce `id` na lista de ids (separados por vírgula). */
export function moverNaLista(ids: string, id: string, sentido: string): string[] {
  const lista = ids.split(',').filter((x) => x !== '')
  const i = lista.indexOf(id)
  const j = sentido === 'up' ? i - 1 : i + 1
  if (i < 0 || j < 0 || j >= lista.length) return lista
  ;[lista[i], lista[j]] = [lista[j] as string, lista[i] as string]
  return lista
}
