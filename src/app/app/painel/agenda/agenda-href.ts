/** O que a URL da agenda guarda: ela é quem define o que se vê (visão, dia, profissionais, cancelados). */
export type AgendaEstado = {
  visao: 'dia' | 'semana' | 'lista'
  data: string
  /** Na visão lista: o período. */
  lista: 'dia' | 'semana'
  /** Vazio = todos. */
  profissionais: string[]
  cancelados: boolean
  /** A unidade do filtro (só em conta de várias unidades); ausente = todas. */
  unidade?: string | null
}

/** Endereço da agenda para um estado; o que é o padrão não vai para a URL. */
export function agendaHref(e: AgendaEstado): string {
  const q = new URLSearchParams({ visao: e.visao, data: e.data })
  if (e.visao === 'lista' && e.lista === 'semana') q.set('lista', 'semana')
  if (e.profissionais.length > 0) q.set('profissionais', e.profissionais.join(','))
  if (e.unidade) q.set('unidade', e.unidade)
  if (e.cancelados) q.set('cancelados', '1')
  return `/painel/agenda?${q.toString()}`
}

/** Liga ou desliga um profissional do filtro. */
export function alternarProfissional(atuais: string[], id: string): string[] {
  return atuais.includes(id) ? atuais.filter((x) => x !== id) : [...atuais, id]
}
