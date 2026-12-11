'use client'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { CalendarPlus, Info } from 'lucide-react'
import { Button } from '@/ui/components'
import { formatLongDate } from '@/ui/format'
import type { EstadoCliente } from '../../_lib/estado'
import { marcarHorario, remarcarHorario } from './actions'
import { BlocoPet } from './blocos/BlocoPet'
import { BlocoProfissional } from './blocos/BlocoProfissional'
import { BlocoQuando } from './blocos/BlocoQuando'
import { BlocoResumo } from './blocos/BlocoResumo'
import { BlocoServicos } from './blocos/BlocoServicos'
import { Comemoracao, type Marcado } from './blocos/Comemoracao'
import { profissionaisPara, semanasLivres, servicosDoPet, type ProfissionalDaLista } from './consultas'
import { blocosDe, fluxoReducer, iniciarFluxo, novaChave, type ServicoPedido, type Sugestao } from './fluxo'
import { rolarAte, rolarAteAgendar } from './LevarAoAgendar'
import type { Consultas, PetDoFluxo } from './tipos'
import { useConsulta } from './use-consulta'

export type RemarcacaoDaCascata = { id: string; petId: string | null; petName: string | null; serviceIds: string[]; services: { name: string; priceCents: number }[]; totalCents: number; professionalId: string; professionalName: string }

export type AgendarCascataProps = {
  slug: string
  /** Hoje, no fuso da loja (`AAAA-MM-DD`). */
  today: string
  pets: PetDoFluxo[]
  modo: 'novo' | 'remarcar'
  inicial?: {
    petId?: string | null
    serviceIds?: string[]
    professionalId?: string | null
    singleProfessional?: boolean
    /** Serviços pedidos à espera do pet (2+ pets): aplicados quando o pet é escolhido. */
    pedidos?: ServicoPedido[]
    /** Aviso do servidor sobre o que caiu da pré-seleção. */
    aviso?: string | null
  }
  remarcacao?: RemarcacaoDaCascata
  /** Com horário futuro a cascata fica fechada atrás de "Agendar outro horário", a menos que `aberta`. */
  recolhida?: boolean
  /** Abre já (pré-seleção pelo endereço). */
  aberta?: boolean
  /** A Google Agenda na comemoração (montada pela página: conectar ou "na sua agenda"). */
  agenda?: ReactNode
  /** Para teste: troca as consultas ao servidor. */
  consultas?: Consultas
}

function consultasDe(slug: string): Consultas {
  return {
    servicos: (petId) => servicosDoPet(slug, petId),
    profissionais: (ids) => profissionaisPara(slug, ids),
    semanas: (q) => semanasLivres(slug, q),
  }
}

/**
 * Agendar (e remarcar) numa tela só: cada escolha faz surgir o bloco seguinte logo abaixo, e o que já foi decidido continua à
 * vista e editável (mudar uma escolha limpa só o que depende dela). O estado todo está no redutor puro (`fluxo.ts`); marcar é
 * uma ação de servidor com a chave de idempotência do fluxo. Se o horário foi tomado, o aviso e as sugestões aparecem no bloco do
 * horário. Marcou: o fluxo vira a comemoração, sem página nova.
 */
export function AgendarCascata(p: AgendarCascataProps) {
  const [aberta, setAberta] = useState(p.aberta === true || p.recolhida !== true)
  const [ciclo, setCiclo] = useState(0)
  // Abrir pelo botão: o botão some e o foco iria ao fim da página; vai ao título do primeiro bloco.
  const [pelaTecla, setPelaTecla] = useState(false)
  // A carga direta por endereço (âncora, pré-seleção) para no esqueleto: quando a cascata monta, leva até o Agendar.
  useEffect(() => {
    if (p.modo !== 'novo') return
    rolarAteAgendar(p.aberta === true)
    // Só quando a cascata monta (ou recomeça por um "De novo": a `key` da página a remonta).
  }, [p.modo, p.aberta])
  if (!aberta) {
    return (
      <Button
        variant="secondary"
        size="lg"
        icon={<CalendarPlus size={18} />}
        onClick={() => {
          setPelaTecla(true)
          setAberta(true)
        }}
        className="af-cl-casc__open"
      >
        Agendar outro horário
      </Button>
    )
  }
  // Marcou e quer outro: recomeça do zero (chave nova), sem a pré-seleção do endereço.
  return <Fluxo key={ciclo} {...p} {...(ciclo > 0 ? { inicial: {} } : {})} focar={pelaTecla} onNovo={() => setCiclo((n) => n + 1)} />
}

function Fluxo(p: AgendarCascataProps & { onNovo: () => void; focar: boolean }) {
  const raiz = useRef<HTMLDivElement>(null)
  const { focar } = p
  useEffect(() => {
    if (focar) raiz.current?.querySelector<HTMLElement>('.af-cl-casc__title')?.focus({ preventScroll: true })
  }, [focar])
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
  // O que já estava na tela quando ela abriu não rola até si.
  const [naAbertura] = useState(blocos)

  const pet = p.pets.find((x) => x.id === s.petId) ?? null

  // Os serviços do pet (preço e tempo do porte): lidos uma vez por pet e usados no bloco, no total e no resumo.
  const buscarServicos = useCallback(() => consultas.servicos(s.petId ?? ''), [consultas, s.petId])
  const servicos = useConsulta(p.modo === 'novo' && (s.petId !== null || p.pets.length === 0) ? buscarServicos : null)
  const catalogo = servicos.pedido?.ok ? servicos.pedido.servicos : []
  const idsChave = s.serviceIds.join(',')
  const buscarProfissionais = useCallback(() => consultas.profissionais(idsChave === '' ? [] : idsChave.split(',')), [consultas, idsChave])
  const profissionais = useConsulta(idsChave === '' ? null : buscarProfissionais)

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

  // Veio com escolhas prontas ("De novo"): assim que as listas delas chegam, a tela para no primeiro passo ainda em aberto, que é o
  // último bloco à vista. Uma vez só: depois disso quem rola é cada bloco novo.
  const parouNoPasso = useRef(false)
  const listasProntas = !pendentes && (s.petId === null || servicos.pedido !== null) && (idsChave === '' || profissionais.pedido !== null)
  const { aberta: preSelecionada, modo } = p
  useEffect(() => {
    if (parouNoPasso.current || modo !== 'novo' || preSelecionada !== true || !listasProntas) return
    parouNoPasso.current = true
    rolarAte(raiz.current?.querySelector('.af-cl-casc__bloco:last-of-type') ?? null)
  }, [modo, preSelecionada, listasProntas])

  const escolhidos = remarcando && p.remarcacao ? p.remarcacao.services : s.serviceIds.flatMap((id) => catalogo.filter((c) => c.id === id).map((c) => ({ name: c.name, priceCents: c.priceCents })))
  const totalCents = remarcando && p.remarcacao ? p.remarcacao.totalCents : s.serviceIds.length > 0 && escolhidos.length === s.serviceIds.length ? escolhidos.reduce((t, x) => t + x.priceCents, 0) : null
  const nomeProfissional = !s.professionalChosen
    ? ''
    : s.professionalId === null
      ? 'Qualquer um'
      : (listaProf?.find((x) => x.id === s.professionalId)?.name ?? (remarcando && p.remarcacao?.professionalId === s.professionalId ? p.remarcacao.professionalName : 'Profissional'))
  const dia = s.date ? formatLongDate(s.date) : ''
  const hora = s.startsLabel ?? ''
  const resumo = { pet: remarcando && p.remarcacao ? p.remarcacao.petName : (pet?.name ?? null), servicos: escolhidos, totalCents, profissional: nomeProfissional, quando: s.startsAt && s.date ? `${dia}, ${hora}` : '' }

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

  if (marcado !== null) {
    return (
      <div className={`af-cl-casc${remarcando ? ' af-cl-casc--solo' : ''}`}>
        <Comemoracao slug={p.slug} marcado={marcado} remarcado={remarcando} dia={dia} hora={hora} resumo={resumo} agenda={p.agenda} onNovo={p.onNovo} />
      </div>
    )
  }

  const escopo = { serviceIds: remarcando ? [] : s.serviceIds, petId: s.petId ?? '', professionalId: s.professionalId, rescheduling: remarcando && p.remarcacao ? p.remarcacao.id : null }
  return (
    <div ref={raiz} className={`af-cl-casc${remarcando ? ' af-cl-casc--solo' : ''}`}>
      {s.avisoFluxo ? (
        <p className="af-cl-casc__aviso" role="status">
          <Info size={16} aria-hidden="true" />
          <span>{s.avisoFluxo}</span>
        </p>
      ) : null}
      {blocos.pet ? <BlocoPet slug={p.slug} pets={p.pets} petId={s.petId} rolar={!naAbertura.pet} onEscolher={(id) => dispatch({ type: 'pet', petId: id })} /> : null}
      {blocos.servicos ? (
        <BlocoServicos
          pedido={servicos.pedido}
          tentar={servicos.tentar}
          escolhidos={s.serviceIds}
          petRotulo={pet ? pet.typeLabel : null}
          rolar={!naAbertura.servicos}
          onAlternar={(id) => dispatch({ type: 'servico', serviceId: id })}
        />
      ) : null}
      {mostraProf ? (
        <BlocoProfissional
          lista={listaProf}
          falha={falhaProf}
          tentar={profissionais.tentar}
          escolhido={s.professionalId}
          decidido={s.professionalChosen}
          ocupado={prontaProf === null && falhaProf === null}
          rolar={!naAbertura.profissional}
          onEscolher={(id) => dispatch({ type: 'profissional', id })}
        />
      ) : null}
      {blocos.dia ? (
        <BlocoQuando
          consultas={consultas}
          today={p.today}
          escopo={escopo}
          rodada={s.rodada}
          date={s.date}
          startsAt={s.startsAt}
          aviso={s.aviso}
          sugestoes={s.sugestoes}
          rolarDia={!naAbertura.dia}
          perto={!mostraProf}
          onDia={(date) => dispatch({ type: 'dia', date })}
          onHorario={(iso, label) => dispatch({ type: 'horario', iso, label })}
        />
      ) : null}
      {blocos.resumo ? (
        <BlocoResumo
          action={enviar}
          remarcar={remarcando}
          note={s.note}
          onNote={(text) => dispatch({ type: 'nota', text })}
          hidden={
            remarcando && p.remarcacao
              ? { appointmentId: p.remarcacao.id, startsAt: s.startsAt ?? '', professionalId: s.professionalId ?? '' }
              : { petId: s.petId ?? '', professionalId: s.professionalId ?? '', startsAt: s.startsAt ?? '', key: s.key }
          }
          repetidos={{ name: 'serviceIds', values: remarcando ? [] : s.serviceIds }}
          resumo={resumo}
        />
      ) : null}
    </div>
  )
}
