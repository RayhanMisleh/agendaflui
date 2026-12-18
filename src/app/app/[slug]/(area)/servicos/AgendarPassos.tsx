'use client'
import { useEffect, useState } from 'react'
import { ChevronLeft, Info } from 'lucide-react'
import { Button, ProgressBar, StepStage } from '@/ui/components'
import { formatDuration, formatMoney } from '@/ui/format'
import { BlocoPet } from '../agendar/blocos/BlocoPet'
import { BlocoProfissional } from '../agendar/blocos/BlocoProfissional'
import { BlocoQuando } from '../agendar/blocos/BlocoQuando'
import { BlocoResumo } from '../agendar/blocos/BlocoResumo'
import { BlocoServicos } from '../agendar/blocos/BlocoServicos'
import { BlocoUnidade } from '../agendar/blocos/BlocoUnidade'
import { Comemoracao } from '../agendar/blocos/Comemoracao'
import type { AgendarProps } from '../agendar/tipos'
import { useAgendar } from '../agendar/use-agendar'
import { completo, passoValido, passosDe, proximoPasso, type Passo } from './passos'

/**
 * A tela Serviços: o mesmo Agendar do Início, um passo por tela (pet, serviços, profissional, dia e horário, confirmar), com a
 * barra de progresso e o "Continuar" que sobe quando a escolha vale. O estado e as consultas são os da cascata (`useAgendar`);
 * cada passo desenha o bloco dela. Marcou: a comemoração toma o lugar, e "Agendar outro horário" recomeça sem a pré-seleção.
 */
export function AgendarPassos(p: AgendarProps) {
  const [ciclo, setCiclo] = useState(0)
  return <Passos key={ciclo} {...p} {...(ciclo > 0 ? { inicial: {} } : {})} onNovo={() => setCiclo((n) => n + 1)} />
}

function Passos(p: AgendarProps & { onNovo: () => void }) {
  const { s, dispatch, marcado, pet, servicos, catalogo, unidades, profissionais, prontaProf, listaProf, falhaProf, resumo, dia, hora, enviar, escopo, consultas } = useAgendar(p)
  const [pedido, setPedido] = useState<Passo>(() => passoValido(s, 'pet'))
  const [direcao, setDirecao] = useState<1 | -1>(1)
  const passos = passosDe(s)
  const passo = passoValido(s, pedido)
  // Algo antes perdeu a escolha (horário tomado, profissional que saiu) ou o passo deixou de existir: a tela vai para o passo certo.
  if (passo !== pedido) setPedido(passo)
  const indice = passos.indexOf(passo)

  // Passo novo começa do topo: sem isso, quem rolou a lista de serviços abria o passo seguinte no meio da tela.
  useEffect(() => {
    if (window.scrollY > 0) window.scrollTo({ top: 0 })
  }, [passo])

  if (marcado !== null) {
    return (
      <div className="af-cl-casc">
        <Comemoracao slug={p.slug} marcado={marcado} remarcado={false} dia={dia} hora={hora} resumo={resumo} agenda={p.agenda} onNovo={p.onNovo} />
      </div>
    )
  }

  const ir = (alvo: Passo, d: 1 | -1) => {
    setPedido(alvo)
    setDirecao(d)
  }
  const minutos = s.serviceIds.reduce((t, id) => t + (catalogo.find((c) => c.id === id)?.durationMin ?? 0), 0)
  const naBarra = {
    pet: pet?.name ?? '',
    servicos: resumo.totalCents !== null ? `Total ${formatMoney(resumo.totalCents)}${minutos > 0 ? ` · ${formatDuration(minutos)}` : ''}` : `${s.serviceIds.length} ${s.serviceIds.length === 1 ? 'serviço' : 'serviços'}`,
    unidade: resumo.unidade?.name ?? '',
    profissional: resumo.profissional,
    horario: resumo.quando,
    confirmar: '',
  }[passo]

  return (
    <div className="af-cl-flow">
      <div className="af-cl-quiz__top">
        {indice > 0 ? (
          <button type="button" className="af-cl-quiz__back" aria-label="Voltar" onClick={() => ir(passos[indice - 1] ?? passo, -1)}>
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
        ) : null}
        <ProgressBar value={indice + 1} max={passos.length} label="Progresso do agendamento" />
      </div>
      {s.avisoFluxo && passo !== 'confirmar' ? (
        <p className="af-cl-casc__aviso" role="status">
          <Info size={16} aria-hidden="true" />
          <span>{s.avisoFluxo}</span>
        </p>
      ) : null}
      <StepStage stepKey={passo} direction={direcao}>
        <div className="af-cl-casc">
          {passo === 'pet' ? <BlocoPet slug={p.slug} pets={p.pets} petId={s.petId} rolar={false} voltaPara={`/${p.slug}/servicos`} onEscolher={(id) => dispatch({ type: 'pet', petId: id })} /> : null}
          {passo === 'servicos' ? (
            <BlocoServicos
              pedido={servicos.pedido}
              tentar={servicos.tentar}
              escolhidos={s.serviceIds}
              petRotulo={pet ? pet.typeLabel : null}
              rolar={false}
              onAlternar={(id) => dispatch({ type: 'servico', serviceId: id })}
            />
          ) : null}
          {passo === 'unidade' ? <BlocoUnidade pedido={unidades.pedido} tentar={unidades.tentar} escolhida={s.unitId} rolar={false} onEscolher={(id) => dispatch({ type: 'unidade', id })} /> : null}
          {passo === 'profissional' ? (
            <BlocoProfissional
              lista={listaProf}
              falha={falhaProf}
              tentar={profissionais.tentar}
              escolhido={s.professionalId}
              decidido={s.professionalChosen}
              ocupado={prontaProf === null && falhaProf === null}
              rolar={false}
              onEscolher={(id) => dispatch({ type: 'profissional', id })}
            />
          ) : null}
          {passo === 'horario' ? (
            <BlocoQuando
              consultas={consultas}
              today={p.today}
              escopo={escopo}
              rodada={s.rodada}
              date={s.date}
              startsAt={s.startsAt}
              aviso={s.aviso}
              sugestoes={s.sugestoes}
              rolarDia={false}
              onDia={(date) => dispatch({ type: 'dia', date })}
              onHorario={(iso, label) => dispatch({ type: 'horario', iso, label })}
            />
          ) : null}
          {passo === 'confirmar' ? (
            <BlocoResumo
              action={enviar}
              remarcar={false}
              note={s.note}
              onNote={(text) => dispatch({ type: 'nota', text })}
              hidden={{ petId: s.petId ?? '', professionalId: s.professionalId ?? '', unitId: s.unitId ?? '', startsAt: s.startsAt ?? '', key: s.key }}
              repetidos={{ name: 'serviceIds', values: s.serviceIds }}
              resumo={resumo}
            />
          ) : null}
        </div>
      </StepStage>
      {passo !== 'confirmar' && completo(s, passo) ? (
        <div className="af-cl-bar">
          <p className="af-cl-bar__summary" aria-live="polite">
            {naBarra}
          </p>
          <Button variant="primary" size="lg" onClick={() => ir(proximoPasso(s, passo), 1)}>
            Continuar
          </Button>
        </div>
      ) : null}
    </div>
  )
}
