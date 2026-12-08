/*
 * Máquina do Agendar: funções puras, sem React. O fluxo anda por passos (pet, serviços, profissional, horário, confirmar);
 * cada escolha limpa o que depende dela, e um horário tomado entre escolher e confirmar volta ao passo do horário mantendo o
 * resto. `AgendarFluxo` só despacha ações e desenha o passo atual.
 */

export type FluxoPasso = 'pet' | 'servicos' | 'profissional' | 'horario' | 'confirmar'
export type Sugestao = { iso: string; label: string; date: string }
/** Um serviço pedido pelo endereço (o cartão do Início) antes de saber o pet. */
export type ServicoPedido = { id: string; name: string }

export type FluxoEstado = {
  modo: 'novo' | 'remarcar'
  passos: FluxoPasso[]
  passo: FluxoPasso
  direction: 1 | -1
  petId: string | null
  serviceIds: string[]
  professionalId: string | null
  /** A pessoa já decidiu o profissional ("Qualquer um" também é uma decisão). */
  professionalChosen: boolean
  date: string | null
  /** Instante ISO do horário escolhido. */
  startsAt: string | null
  /** O rótulo local dele ("14:30"), como a loja o ofereceu. */
  startsLabel: string | null
  note: string
  /** Chave de idempotência do fluxo: nasce uma vez e não muda. */
  key: string
  aviso: string | null
  sugestoes: Sugestao[]
  /** Só um profissional faz os serviços escolhidos: o passo do profissional some. */
  semProfissional: boolean
  /** O fluxo começa sem passo de pet (um só pet agendável, ou loja sem pets). */
  semPet: boolean
  /**
   * Serviços pedidos pelo endereço quando ainda falta escolher o pet (2+ pets): ficam guardados e, escolhido o pet, só os
   * oferecidos a ele entram (`ofertados`). Somem quando a pessoa mexe nos serviços ela mesma.
   */
  pedidos: ServicoPedido[]
  /** O pet para o qual os pedidos já foram conferidos (`null`: ainda não). */
  pedidosDoPet: string | null
  /** Aviso curto sobre a escolha ("Tosa não é oferecido para Thor."), mostrado acima do passo até a pessoa seguir. */
  avisoFluxo: string | null
}

export type FluxoAcao =
  | { type: 'pet'; petId: string }
  | { type: 'servico'; serviceId: string }
  | { type: 'profissional'; id: string | null }
  | { type: 'unico'; id: string }
  | { type: 'dia'; date: string }
  | { type: 'horario'; iso: string; label: string }
  | { type: 'nota'; text: string }
  | { type: 'avancar' }
  | { type: 'voltar' }
  | { type: 'ir'; passo: FluxoPasso }
  | { type: 'ocupado'; message: string; sugestoes: Sugestao[] }
  /** Chegaram os serviços do pet escolhido: aplica os pedidos que valem para ele (os do Clube, `locked`, caem). */
  | { type: 'ofertados'; petId: string; servicos: { id: string; locked: boolean }[]; petName: string }
  /** O profissional escolhido não faz mais os serviços (ex.: remarcar com quem saiu): volta ao passo do profissional. */
  | { type: 'profissionalSaiu'; message: string }

function passosDe(modo: 'novo' | 'remarcar', o: { semPet: boolean; semProfissional: boolean }): FluxoPasso[] {
  if (modo === 'remarcar') return ['profissional', 'horario', 'confirmar']
  const todos: FluxoPasso[] = ['pet', 'servicos', 'profissional', 'horario', 'confirmar']
  return todos.filter((p) => !(p === 'pet' && o.semPet) && !(p === 'profissional' && o.semProfissional))
}

export function podeAvancar(s: FluxoEstado): boolean {
  switch (s.passo) {
    case 'pet':
      return s.petId !== null
    case 'servicos':
      return s.serviceIds.length > 0
    case 'profissional':
      return s.professionalChosen
    case 'horario':
      return s.startsAt !== null
    case 'confirmar':
      return true
  }
}

function completo(s: Pick<FluxoEstado, 'petId' | 'serviceIds' | 'professionalChosen' | 'startsAt'>, p: FluxoPasso): boolean {
  switch (p) {
    case 'pet':
      return s.petId !== null
    case 'servicos':
      return s.serviceIds.length > 0
    case 'profissional':
      return s.professionalChosen
    case 'horario':
      return s.startsAt !== null
    case 'confirmar':
      return false
  }
}

/** "Banho", "Banho e Tosa", "Banho, Tosa e Hidratação". */
function lista(nomes: string[]): string {
  return nomes.length <= 1 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1) ?? ''}`
}

/**
 * Quais dos serviços pedidos valem para o pet (ou para a loja, sem nicho), e o aviso curto dos que caem: os que não são feitos
 * para ele ("Tosa não é oferecido para Thor.") e os do Clube para quem não é do Clube ("Spa é só para quem é do Clube.").
 * `servicos`: o que o pet pode receber, com `locked` nos do Clube.
 */
export function filtrarPedidos(pedidos: ServicoPedido[], servicos: readonly { id: string; locked: boolean }[], petName: string | null): { ids: string[]; aviso: string | null } {
  const de = (p: ServicoPedido) => servicos.find((s) => s.id === p.id)
  const ids = pedidos.filter((p) => de(p)?.locked === false).map((p) => p.id)
  const fora = pedidos.filter((p) => de(p) === undefined).map((p) => p.name)
  const clube = pedidos.filter((p) => de(p)?.locked === true).map((p) => p.name)
  const avisos = [
    ...(fora.length > 0 ? [`${lista(fora)} ${fora.length === 1 ? 'não é oferecido' : 'não são oferecidos'}${petName ? ` para ${petName}` : ''}.`] : []),
    ...(clube.length > 0 ? [`${lista(clube)} ${clube.length === 1 ? 'é' : 'são'} só para quem é do Clube.`] : []),
  ]
  return { ids, aviso: avisos.length > 0 ? avisos.join(' ') : null }
}

export function iniciarFluxo(i: {
  key: string
  modo: 'novo' | 'remarcar'
  pets: { id: string; bookable: boolean }[]
  petId?: string | null
  serviceIds?: string[]
  professionalId?: string | null
  singleProfessional?: boolean
  /** Serviços pedidos à espera do pet (só vale sem pet escolhido e com pets para escolher). */
  pedidos?: ServicoPedido[]
  /** Aviso já calculado no servidor (serviço pedido que não vale para o único pet). */
  aviso?: string | null
}): FluxoEstado {
  const agendaveis = i.pets.filter((p) => p.bookable)
  // Sem o passo do pet só quando há um único pet agendável ou nenhum cadastro; com pets não agendáveis (ex.: só gatos e a loja desligou gatos) o passo fica, com o aviso.
  const semPet = i.modo === 'novo' && (agendaveis.length === 1 || i.pets.length === 0)
  const pedido = i.petId && agendaveis.some((p) => p.id === i.petId) ? i.petId : null
  const remarcando = i.modo === 'remarcar'
  const petId = remarcando ? (i.petId ?? null) : (pedido ?? (semPet ? (agendaveis[0]?.id ?? null) : null))
  // Loja sem pets (nenhum cadastro) escolhe serviços sem pet; com pets, só depois de escolher o pet.
  const serviceIds = remarcando ? [...new Set(i.serviceIds ?? [])] : petId !== null || i.pets.length === 0 ? [...new Set(i.serviceIds ?? [])] : []
  const professionalChosen = i.modo === 'novo' ? serviceIds.length > 0 && i.professionalId !== undefined : i.professionalId !== undefined
  const semProfissional = i.singleProfessional === true && i.modo === 'novo'
  const passos = passosDe(i.modo, { semPet, semProfissional })
  const base = {
    petId,
    serviceIds,
    professionalChosen: i.modo === 'remarcar' ? professionalChosen : semProfissional ? serviceIds.length > 0 : professionalChosen,
    startsAt: null,
  }
  const primeiro = passos.find((p) => !completo(base, p)) ?? 'horario'
  return {
    modo: i.modo,
    passos,
    passo: primeiro,
    direction: 1,
    petId,
    serviceIds,
    professionalId: professionalChosen ? (i.professionalId ?? null) : null,
    professionalChosen: base.professionalChosen,
    date: null,
    startsAt: null,
    startsLabel: null,
    note: '',
    key: i.key,
    aviso: null,
    sugestoes: [],
    semProfissional,
    semPet,
    pedidos: i.modo === 'novo' && petId === null && i.pets.length > 0 ? (i.pedidos ?? []) : [],
    pedidosDoPet: null,
    avisoFluxo: i.aviso ?? null,
  }
}

function recalcular(s: FluxoEstado, mudanca: Partial<FluxoEstado>): FluxoEstado {
  const n = { ...s, ...mudanca }
  const passos = passosDe(n.modo, n)
  return { ...n, passos, passo: passos.includes(n.passo) ? n.passo : (passos[passos.length - 1] ?? n.passo) }
}

const semHorario = (): Pick<FluxoEstado, 'startsAt' | 'startsLabel' | 'aviso' | 'sugestoes'> => ({ startsAt: null, startsLabel: null, aviso: null, sugestoes: [] })

export function fluxoReducer(s: FluxoEstado, a: FluxoAcao): FluxoEstado {
  switch (a.type) {
    case 'pet': {
      if (a.petId === s.petId) return s
      return recalcular(s, { petId: a.petId, serviceIds: [], professionalId: null, professionalChosen: false, semProfissional: false, date: null, pedidosDoPet: null, avisoFluxo: null, ...semHorario() })
    }
    case 'servico': {
      const ja = s.serviceIds.includes(a.serviceId)
      const serviceIds = ja ? s.serviceIds.filter((id) => id !== a.serviceId) : [...s.serviceIds, a.serviceId]
      return recalcular(s, { serviceIds, professionalId: null, professionalChosen: false, semProfissional: false, pedidos: [], avisoFluxo: null, ...semHorario() })
    }
    case 'profissional': {
      if (s.professionalChosen && a.id === s.professionalId) return s
      return { ...s, professionalId: a.id, professionalChosen: true, ...semHorario() }
    }
    case 'unico': {
      // Só um profissional faz tudo: escolhido sem perguntar, e o passo sai do caminho (ao voltar, pula-se por cima dele).
      const depois = s.passos[s.passos.indexOf('profissional') + 1]
      const n = recalcular(s, { professionalId: a.id, professionalChosen: true, semProfissional: true, ...semHorario() })
      return depois && s.passo === 'profissional' ? { ...n, passo: depois, direction: 1 } : n
    }
    case 'dia': {
      if (a.date === s.date) return s
      return { ...s, date: a.date, ...semHorario() }
    }
    case 'horario': {
      const doutroDia = s.sugestoes.find((x) => x.iso === a.iso)
      return { ...s, startsAt: a.iso, startsLabel: doutroDia?.label ?? a.label, ...(doutroDia ? { date: doutroDia.date } : {}), aviso: null, sugestoes: [] }
    }
    case 'nota':
      return { ...s, note: a.text }
    case 'avancar': {
      if (!podeAvancar(s)) return s
      // Pet escolhido e os serviços pedidos já valem para ele: pula a lista de serviços (voltar ainda passa por ela).
      const pula = s.passo === 'pet' && s.pedidosDoPet === s.petId && s.serviceIds.length > 0
      const proximo = s.passos[s.passos.indexOf(s.passo) + (pula ? 2 : 1)]
      // O aviso fica no passo onde a pessoa chega; ao seguir dele, some.
      const aviso = s.passo === 'pet' ? s.avisoFluxo : null
      return proximo ? { ...s, passo: proximo, direction: 1, avisoFluxo: aviso } : s
    }
    case 'voltar': {
      const anterior = s.passos[s.passos.indexOf(s.passo) - 1]
      return anterior ? { ...s, passo: anterior, direction: -1 } : s
    }
    case 'ir': {
      if (!s.passos.includes(a.passo)) return s
      return { ...s, passo: a.passo, direction: s.passos.indexOf(a.passo) >= s.passos.indexOf(s.passo) ? 1 : -1 }
    }
    case 'ocupado':
      return { ...s, passo: 'horario', direction: -1, startsAt: null, startsLabel: null, aviso: a.message, sugestoes: a.sugestoes }
    case 'ofertados': {
      if (a.petId !== s.petId || s.pedidos.length === 0 || s.pedidosDoPet === s.petId) return s
      const { ids, aviso } = filtrarPedidos(s.pedidos, a.servicos, a.petName)
      return recalcular(s, { serviceIds: ids, pedidosDoPet: a.petId, avisoFluxo: aviso, professionalId: null, professionalChosen: false, semProfissional: false, ...semHorario() })
    }
    case 'profissionalSaiu': {
      if (!s.passos.includes('profissional')) return s
      return { ...s, passo: 'profissional', direction: -1, professionalId: null, professionalChosen: false, avisoFluxo: a.message, ...semHorario() }
    }
  }
}

/** Chave nova de idempotência (1 a 80 caracteres `[A-Za-z0-9_-]`): UUID sem hífens. */
export function novaChave(): string {
  return crypto.randomUUID().replaceAll('-', '')
}
