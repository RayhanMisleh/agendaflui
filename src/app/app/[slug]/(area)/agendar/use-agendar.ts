'use client'
import { useCallback, useEffect, useMemo, useReducer, useState } from 'react'
import { formatLongDate } from '@/ui/format'
import type { EstadoCliente } from '../../_lib/estado'
import { marcarHorario, remarcarHorario } from './actions'
import type { Marcado } from './blocos/Comemoracao'
import { profissionaisPara, semanasLivres, servicosDoPet, unidadesPara, type ProfissionalDaLista } from './consultas'
import { blocosDe, fluxoReducer, iniciarFluxo, novaChave, type Sugestao } from './fluxo'
import type { AgendarProps, Consultas } from './tipos'
import { useConsulta } from './use-consulta'

function consultasDe(slug: string): Consultas {
  return {
    servicos: (petId) => servicosDoPet(slug, petId),
    unidades: (ids) => unidadesPara(slug, ids),
    profissionais: (ids, unitId) => profissionaisPara(slug, ids, unitId),
    semanas: (q) => semanasLivres(slug, q),
  }
}

/**
 * Tudo o que o Agendar sabe e faz, sem desenho: o estado das escolhas, as consultas ao servidor (serviços do pet, profissionais),
 * os acertos entre elas e marcar. A cascata do Remarcar e os passos de Serviços desenham o mesmo estado de jeitos diferentes.
 */
export function useAgendar(p: AgendarProps) {
  const consultas = useMemo(() => p.consultas ?? consultasDe(p.slug), [p.consultas, p.slug])
  const remarcando = p.modo === 'remarcar' && p.remarcacao !== undefined
  const [s, dispatch] = useReducer(fluxoReducer, undefined, () =>
    iniciarFluxo({
      key: novaChave(),
      modo: p.modo,
      pets: p.pets.map((x) => ({ id: x.id, bookable: x.bookable })),
      ...(remarcando && p.remarcacao ? { petId: p.remarcacao.petId, serviceIds: p.remarcacao.serviceIds, professionalId: p.remarcacao.professionalId } : (p.inicial ?? {})),
    }),
  )
  const [marcado, setMarcado] = useState<Marcado | null>(null)
  const blocos = blocosDe(s)

  const pet = p.pets.find((x) => x.id === s.petId) ?? null

  // Os serviços do pet (preço e tempo do porte): lidos uma vez por pet e usados no bloco, no total e no resumo.
  const buscarServicos = useCallback(() => consultas.servicos(s.petId ?? ''), [consultas, s.petId])
  const servicos = useConsulta(p.modo === 'novo' && (s.petId !== null || p.pets.length === 0) ? buscarServicos : null)
  const catalogo = servicos.pedido?.ok ? servicos.pedido.servicos : []
  const idsChave = s.serviceIds.join(',')
  // As unidades que atendem os serviços (só em conta de várias): uma só serve, e ela é escolhida sem perguntar.
  const buscarUnidades = useCallback(() => consultas.unidades(idsChave === '' ? [] : idsChave.split(',')), [consultas, idsChave])
  const unidades = useConsulta(s.multi && idsChave !== '' ? buscarUnidades : null)
  const listaUnidades = unidades.pedido?.ok ? unidades.pedido.unidades : null
  const falhaUnidades = unidades.pedido && !unidades.pedido.ok ? unidades.pedido.message : null
  const unicaUnidade = listaUnidades?.length === 1 ? (listaUnidades[0]?.id ?? null) : null
  const { unitId, semUnidade } = s
  useEffect(() => {
    if (unicaUnidade !== null && unitId === null && !semUnidade) dispatch({ type: 'unidadeUnica', id: unicaUnidade })
  }, [unicaUnidade, unitId, semUnidade])
  // Remarcar vale a unidade do horário marcado; o fluxo novo, a escolhida (sem ela, em conta de várias, os profissionais esperam).
  const unidadeDoFluxo = remarcando ? (p.remarcacao?.unit?.id ?? null) : unitId
  const buscarProfissionais = useCallback(() => consultas.profissionais(idsChave === '' ? [] : idsChave.split(','), unidadeDoFluxo), [consultas, idsChave, unidadeDoFluxo])
  const profissionais = useConsulta(idsChave === '' || (s.multi && unitId === null) ? null : buscarProfissionais)

  // Serviço pedido pelo endereço antes do pet: chegada a lista do pet escolhido, ficam só os que valem para ele (com aviso).
  const pendentes = s.pedidos.length > 0 && s.petId !== null && s.pedidosDoPet !== s.petId
  const listaDoPet = servicos.pedido?.ok ? servicos.pedido.servicos : null
  const petEscolhido = s.petId
  const nomeDoPet = pet?.name ?? ''
  useEffect(() => {
    if (!pendentes || petEscolhido === null || listaDoPet === null) return
    dispatch({ type: 'ofertados', petId: petEscolhido, petName: nomeDoPet, servicos: listaDoPet.map((x) => ({ id: x.id, locked: x.locked })) })
  }, [pendentes, petEscolhido, nomeDoPet, listaDoPet])

  // A lista de profissionais fica na tela (esmaecida) enquanto a nova carrega: o bloco não pisca nem faz a página rolar.
  const prontaProf = profissionais.pedido?.ok ? profissionais.pedido.profissionais : null
  const [vistaProf, setVistaProf] = useState<ProfissionalDaLista[] | null>(null)
  if (prontaProf !== null && prontaProf !== vistaProf) setVistaProf(prontaProf)
  const listaProf = prontaProf ?? vistaProf
  const falhaProf = profissionais.pedido && !profissionais.pedido.ok ? profissionais.pedido.message : null

  // O profissional já escolhido não faz mais estes serviços (remarcar com quem saiu da loja): a grade falharia sempre; o fluxo
  // limpa a escolha e diz por quê. Só um profissional faz tudo: escolhido sem perguntar, e o bloco some.
  const profissionalAtual = s.professionalChosen ? s.professionalId : null
  const saiu = prontaProf !== null && profissionalAtual !== null && !prontaProf.some((x) => x.id === profissionalAtual)
  const nomeDeQuemSaiu = remarcando && p.remarcacao?.professionalId === profissionalAtual ? p.remarcacao.professionalName : null
  const unicoId = prontaProf?.length === 1 ? (prontaProf[0]?.id ?? null) : null
  const { professionalChosen } = s
  useEffect(() => {
    if (saiu) dispatch({ type: 'profissionalSaiu', message: `${nomeDeQuemSaiu ?? 'Este profissional'} não atende mais ${s.serviceIds.length === 1 ? 'este serviço' : 'estes serviços'}. Escolha outro profissional.` })
    else if (unicoId !== null && !professionalChosen) dispatch({ type: 'unico', id: unicoId })
  }, [saiu, nomeDeQuemSaiu, s.serviceIds.length, unicoId, professionalChosen])
  const mostraProf = blocos.profissional && (falhaProf !== null || (listaProf !== null && listaProf.length !== 1))

  const escolhidos = remarcando && p.remarcacao ? p.remarcacao.services : s.serviceIds.flatMap((id) => catalogo.filter((c) => c.id === id).map((c) => ({ name: c.name, priceCents: c.priceCents })))
  const totalCents = remarcando && p.remarcacao ? p.remarcacao.totalCents : s.serviceIds.length > 0 && escolhidos.length === s.serviceIds.length ? escolhidos.reduce((t, x) => t + x.priceCents, 0) : null
  const nomeProfissional = !s.professionalChosen
    ? ''
    : s.professionalId === null
      ? 'Qualquer um'
      : (listaProf?.find((x) => x.id === s.professionalId)?.name ?? (remarcando && p.remarcacao?.professionalId === s.professionalId ? p.remarcacao.professionalName : 'Profissional'))
  const dia = s.date ? formatLongDate(s.date) : ''
  const hora = s.startsLabel ?? ''
  const resumo = { pet: remarcando && p.remarcacao ? p.remarcacao.petName : (pet?.name ?? null), servicos: escolhidos, totalCents, profissional: nomeProfissional, quando: s.startsAt && s.date ? `${dia}, ${hora}` : '', unidade: remarcando && p.remarcacao ? p.remarcacao.unit : (listaUnidades?.find((u) => u.id === unitId) ?? null) }

  // Marcar: a ação devolve `conflict` quando o horário foi tomado (o aviso e as sugestões vão ao bloco do horário) e `ok` quando gravou.
  const acaoMarcar = remarcando ? remarcarHorario : marcarHorario
  const enviar = useCallback(
    async (prev: EstadoCliente, fd: FormData): Promise<EstadoCliente> => {
      const r = await acaoMarcar(p.slug, prev, fd)
      if (r.conflict) {
        const sugestoes: Sugestao[] = r.conflict.nearest.map((n) => ({ iso: n.iso, label: n.label, date: n.date }))
        dispatch({ type: 'ocupado', message: r.message ?? 'Esse horário acabou de ser ocupado. Escolha outro.', sugestoes })
      } else if (r.ok) {
        const total = Number(r.values.totalCents)
        setMarcado({ id: r.values.id ?? '', status: r.values.status === 'PENDING' ? 'PENDING' : 'CONFIRMED', professionalName: r.values.professionalName || null, totalCents: r.values.totalCents && Number.isFinite(total) ? total : null })
      }
      return r
    },
    [acaoMarcar, p.slug],
  )

  const escopo = { serviceIds: remarcando ? [] : s.serviceIds, petId: s.petId ?? '', professionalId: s.professionalId, rescheduling: remarcando && p.remarcacao ? p.remarcacao.id : null, unitId: remarcando ? null : unitId }
  return { consultas, remarcando, s, dispatch, marcado, blocos, pet, servicos, unidades, listaUnidades, falhaUnidades, catalogo, idsChave, profissionais, pendentes, prontaProf, listaProf, falhaProf, mostraProf, resumo, dia, hora, enviar, escopo }
}
