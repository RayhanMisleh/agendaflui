'use client'
import { useState, type ReactNode } from 'react'
import { Info } from 'lucide-react'
import { BlocoPet } from './blocos/BlocoPet'
import { BlocoProfissional } from './blocos/BlocoProfissional'
import { BlocoQuando } from './blocos/BlocoQuando'
import { BlocoResumo } from './blocos/BlocoResumo'
import { BlocoServicos } from './blocos/BlocoServicos'
import { Comemoracao } from './blocos/Comemoracao'
import type { ServicoPedido } from './fluxo'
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
  const [ciclo, setCiclo] = useState(0)
  // Marcou e quer outro: recomeça do zero (chave nova), sem a pré-seleção do endereço.
  return <Fluxo key={ciclo} {...p} {...(ciclo > 0 ? { inicial: {} } : {})} onNovo={() => setCiclo((n) => n + 1)} />
}

function Fluxo(p: AgendarCascataProps & { onNovo: () => void }) {
  const { s, dispatch, marcado, blocos, pet, servicos, profissionais, listaProf, falhaProf, prontaProf, mostraProf, resumo, dia, hora, enviar, escopo, consultas, remarcando } = useAgendar(p)
  // O que já estava na tela quando ela abriu não rola até si.
  const [naAbertura] = useState(blocos)

  if (marcado !== null) {
    return (
      <div className="af-cl-casc">
        <Comemoracao slug={p.slug} marcado={marcado} remarcado={remarcando} dia={dia} hora={hora} resumo={resumo} agenda={p.agenda} onNovo={p.onNovo} />
      </div>
    )
  }

  return (
    <div className="af-cl-casc">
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
