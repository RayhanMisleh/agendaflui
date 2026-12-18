/*
 * Máquina do Agendar: funções puras, sem React. As escolhas são pet, serviços, profissional, dia e horário; cada uma limpa o
 * que depende dela, e um horário tomado entre escolher e confirmar volta ao horário mantendo o resto. `AgendarCascata` só
 * despacha ações e desenha os blocos que `blocosDe` manda mostrar, um abaixo do outro.
 */

export type Sugestao = { iso: string; label: string; date: string }
/** Um serviço pedido pelo endereço (o cartão do Início) antes de saber o pet. */
export type ServicoPedido = { id: string; name: string }

export type FluxoEstado = {
  modo: 'novo' | 'remarcar'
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
  /** Sobe a cada horário tomado: a grade de horários é lida de novo. */
  rodada: number
  /** Só um profissional faz os serviços escolhidos: o bloco do profissional some. */
  semProfissional: boolean
  /** Conta de várias unidades: o fluxo novo tem o passo "Qual unidade?" (no Remarcar vale a unidade do horário). */
  multi: boolean
  unitId: string | null
  /** Só uma unidade serve os serviços escolhidos: escolhida sem perguntar, e o passo some. */
  semUnidade: boolean
  /** O fluxo começa sem bloco de pet (um só pet agendável, ou loja sem pets). */
  semPet: boolean
  /**
   * Serviços pedidos pelo endereço quando ainda falta escolher o pet (2+ pets): ficam guardados e, escolhido o pet, só os
   * oferecidos a ele entram (`ofertados`). Somem quando a pessoa mexe nos serviços ela mesma.
   */
  pedidos: ServicoPedido[]
  /** O pet para o qual os pedidos já foram conferidos (`null`: ainda não). */
  pedidosDoPet: string | null
  /** Aviso curto sobre a escolha ("Tosa não é oferecido para Thor."), mostrado acima da cascata até a pessoa mexer. */
  avisoFluxo: string | null
}

export type FluxoAcao =
  | { type: 'pet'; petId: string }
  | { type: 'servico'; serviceId: string }
  | { type: 'profissional'; id: string | null }
  | { type: 'unico'; id: string }
  | { type: 'unidade'; id: string }
  | { type: 'unidadeUnica'; id: string }
  | { type: 'dia'; date: string }
  | { type: 'horario'; iso: string; label: string }
  | { type: 'nota'; text: string }
  | { type: 'ocupado'; message: string; sugestoes: Sugestao[] }
  /** Chegaram os serviços do pet escolhido: aplica os pedidos que valem para ele (os do Clube, `locked`, caem). */
  | { type: 'ofertados'; petId: string; servicos: { id: string; locked: boolean }[]; petName: string }
  /** O profissional escolhido não faz mais os serviços (ex.: remarcar com quem saiu): volta à escolha do profissional. */
  | { type: 'profissionalSaiu'; message: string }

/** Quais blocos da cascata aparecem, só pelas escolhas já feitas (a lista de profissionais e a grade de dias são de quem desenha). */
export type Blocos = { pet: boolean; servicos: boolean; profissional: boolean; dia: boolean; resumo: boolean }

export function blocosDe(s: FluxoEstado): Blocos {
  const novo = s.modo === 'novo'
  const comServicos = s.serviceIds.length > 0
  return {
    pet: novo && !s.semPet,
    servicos: novo && (s.petId !== null || s.semPet),
    profissional: comServicos && !s.semProfissional,
    dia: comServicos && s.professionalChosen,
    resumo: s.startsAt !== null,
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
  /** Conta de várias unidades (só vale no fluxo novo) e a unidade já pedida pelo endereço. */
  multi?: boolean
  unitId?: string | null
  /** Serviços pedidos à espera do pet (só vale sem pet escolhido e com pets para escolher). */
  pedidos?: ServicoPedido[]
  /** Aviso já calculado no servidor (serviço pedido que não vale para o único pet). */
  aviso?: string | null
}): FluxoEstado {
  const agendaveis = i.pets.filter((p) => p.bookable)
  // Sem o bloco do pet só quando há um único pet agendável ou nenhum cadastro; com pets não agendáveis (ex.: só gatos e a loja desligou gatos) o bloco fica, com o aviso.
  const semPet = i.modo === 'novo' && (agendaveis.length === 1 || i.pets.length === 0)
  const pedido = i.petId && agendaveis.some((p) => p.id === i.petId) ? i.petId : null
  const remarcando = i.modo === 'remarcar'
  const petId = remarcando ? (i.petId ?? null) : (pedido ?? (semPet ? (agendaveis[0]?.id ?? null) : null))
  // Loja sem pets (nenhum cadastro) escolhe serviços sem pet; com pets, só depois de escolher o pet.
  const serviceIds = remarcando ? [...new Set(i.serviceIds ?? [])] : petId !== null || i.pets.length === 0 ? [...new Set(i.serviceIds ?? [])] : []
  const professionalChosen = i.modo === 'novo' ? serviceIds.length > 0 && i.professionalId !== undefined : i.professionalId !== undefined
  const semProfissional = i.singleProfessional === true && i.modo === 'novo'
  return {
    modo: i.modo,
    petId,
    serviceIds,
    professionalId: professionalChosen ? (i.professionalId ?? null) : null,
    professionalChosen: remarcando ? professionalChosen : semProfissional ? serviceIds.length > 0 : professionalChosen,
    date: null,
    startsAt: null,
    startsLabel: null,
    note: '',
    key: i.key,
    aviso: null,
    sugestoes: [],
    rodada: 0,
    semProfissional,
    multi: i.multi === true && i.modo === 'novo',
    unitId: i.multi === true && i.modo === 'novo' && serviceIds.length > 0 ? (i.unitId ?? null) : null,
    semUnidade: false,
    semPet,
    pedidos: i.modo === 'novo' && petId === null && i.pets.length > 0 ? (i.pedidos ?? []) : [],
    pedidosDoPet: null,
    avisoFluxo: i.aviso ?? null,
  }
}

const semHorario = (): Pick<FluxoEstado, 'startsAt' | 'startsLabel' | 'aviso' | 'sugestoes'> => ({ startsAt: null, startsLabel: null, aviso: null, sugestoes: [] })

export function fluxoReducer(s: FluxoEstado, a: FluxoAcao): FluxoEstado {
  switch (a.type) {
    case 'pet': {
      if (a.petId === s.petId) return s
      return { ...s, petId: a.petId, serviceIds: [], unitId: null, semUnidade: false, professionalId: null, professionalChosen: false, semProfissional: false, date: null, pedidosDoPet: null, avisoFluxo: null, ...semHorario() }
    }
    case 'servico': {
      const ja = s.serviceIds.includes(a.serviceId)
      const serviceIds = ja ? s.serviceIds.filter((id) => id !== a.serviceId) : [...s.serviceIds, a.serviceId]
      return { ...s, serviceIds, unitId: null, semUnidade: false, professionalId: null, professionalChosen: false, semProfissional: false, pedidos: [], avisoFluxo: null, ...semHorario() }
    }
    case 'profissional': {
      if (s.professionalChosen && a.id === s.professionalId) return s
      return { ...s, professionalId: a.id, professionalChosen: true, ...semHorario() }
    }
    case 'unidade': {
      if (a.id === s.unitId) return s
      return { ...s, unitId: a.id, professionalId: null, professionalChosen: false, semProfissional: false, date: null, ...semHorario() }
    }
    // Só uma unidade serve os serviços: escolhida sem perguntar, e o passo sai do caminho.
    case 'unidadeUnica':
      return { ...s, unitId: a.id, semUnidade: true, professionalId: null, professionalChosen: false, semProfissional: false, date: null, ...semHorario() }
    // Só um profissional faz tudo: escolhido sem perguntar, e o bloco sai do caminho.
    case 'unico':
      return { ...s, professionalId: a.id, professionalChosen: true, semProfissional: true, ...semHorario() }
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
    case 'ocupado':
      return { ...s, startsAt: null, startsLabel: null, aviso: a.message, sugestoes: a.sugestoes, rodada: s.rodada + 1 }
    case 'ofertados': {
      if (a.petId !== s.petId || s.pedidos.length === 0 || s.pedidosDoPet === s.petId) return s
      const { ids, aviso } = filtrarPedidos(s.pedidos, a.servicos, a.petName)
      return { ...s, serviceIds: ids, pedidosDoPet: a.petId, avisoFluxo: aviso, professionalId: null, professionalChosen: false, semProfissional: false, ...semHorario() }
    }
    case 'profissionalSaiu':
      return { ...s, professionalId: null, professionalChosen: false, avisoFluxo: a.message, ...semHorario() }
  }
}

export type Periodo = 'Manhã' | 'Tarde' | 'Noite'

/** Em que parte do dia cai um horário ("09:00" é manhã, "12:00" a "17:59" tarde, depois noite). */
export function periodoDe(label: string): Periodo {
  const hora = Number(label.slice(0, 2))
  return hora < 12 ? 'Manhã' : hora < 18 ? 'Tarde' : 'Noite'
}

/** Chave nova de idempotência (1 a 80 caracteres `[A-Za-z0-9_-]`): UUID sem hífens. */
export function novaChave(): string {
  return crypto.randomUUID().replaceAll('-', '')
}
