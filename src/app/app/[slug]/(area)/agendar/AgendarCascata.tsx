'use client'
import { useState } from 'react'
import { Info } from 'lucide-react'
import { BlocoProfissional } from './blocos/BlocoProfissional'
import { BlocoQuando } from './blocos/BlocoQuando'
import { BlocoResumo } from './blocos/BlocoResumo'
import { Comemoracao } from './blocos/Comemoracao'
import type { AgendarProps, RemarcacaoDaCascata } from './tipos'
import { useAgendar } from './use-agendar'

export type { RemarcacaoDaCascata }

export type AgendarCascataProps = Pick<AgendarProps, 'slug' | 'today' | 'agenda' | 'consultas'> & { remarcacao: RemarcacaoDaCascata }

/**
 * O Remarcar: profissional, dia e horário numa tela só, cada escolha fazendo surgir o bloco seguinte logo abaixo, e o que já foi
 * decidido continua à vista e editável (mudar uma escolha limpa só o que depende dela). O pet e os serviços são os do horário
 * antigo e não mudam. O estado todo está no redutor puro (`fluxo.ts`); remarcar é uma ação de servidor com a chave de
 * idempotência do fluxo. Se o horário foi tomado, o aviso e as sugestões aparecem no bloco do horário. Remarcou: o fluxo vira a
 * comemoração, sem página nova.
 */
export function AgendarCascata(p: AgendarCascataProps) {
  const { s, dispatch, marcado, blocos, listaProf, falhaProf, profissionais, prontaProf, mostraProf, resumo, dia, hora, enviar, escopo, consultas } = useAgendar({ ...p, pets: [], modo: 'remarcar' })
  // O que já estava na tela quando ela abriu não rola até si.
  const [naAbertura] = useState(blocos)

  if (marcado !== null) {
    return (
      <div className="af-cl-casc">
        <Comemoracao slug={p.slug} marcado={marcado} remarcado dia={dia} hora={hora} resumo={resumo} agenda={p.agenda} />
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
          remarcar
          note={s.note}
          onNote={(text) => dispatch({ type: 'nota', text })}
          hidden={{ appointmentId: p.remarcacao.id, startsAt: s.startsAt ?? '', professionalId: s.professionalId ?? '' }}
          repetidos={{ name: 'serviceIds', values: [] }}
          resumo={resumo}
        />
      ) : null}
    </div>
  )
}
