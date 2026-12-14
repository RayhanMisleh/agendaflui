'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarPlus, Info } from 'lucide-react'
import { Button } from '@/ui/components'
import { BlocoPet } from './blocos/BlocoPet'
import { BlocoProfissional } from './blocos/BlocoProfissional'
import { BlocoQuando } from './blocos/BlocoQuando'
import { BlocoResumo } from './blocos/BlocoResumo'
import { BlocoServicos } from './blocos/BlocoServicos'
import { Comemoracao } from './blocos/Comemoracao'
import type { ServicoPedido } from './fluxo'
import { rolarAte, rolarAteAgendar } from './LevarAoAgendar'
import type { Consultas, PetDoFluxo } from './tipos'
import { useAgendar } from './use-agendar'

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
  const { s, dispatch, marcado, blocos, pet, servicos, idsChave, profissionais, pendentes, listaProf, falhaProf, prontaProf, mostraProf, resumo, dia, hora, enviar, escopo, consultas, remarcando } = useAgendar(p)
  // O que já estava na tela quando ela abriu não rola até si.
  const [naAbertura] = useState(blocos)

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

  if (marcado !== null) {
    return (
      <div className={`af-cl-casc${remarcando ? ' af-cl-casc--solo' : ''}`}>
        <Comemoracao slug={p.slug} marcado={marcado} remarcado={remarcando} dia={dia} hora={hora} resumo={resumo} agenda={p.agenda} onNovo={p.onNovo} />
      </div>
    )
  }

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
