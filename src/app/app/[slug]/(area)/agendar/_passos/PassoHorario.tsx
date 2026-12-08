'use client'
import { useCallback, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { SlotCalendar, SlotGrid } from '@/ui/components'
import type { SemanasLivres } from '../consultas'
import type { Sugestao } from '../fluxo'
import type { Consultas } from '../tipos'
import { useConsulta } from '../use-consulta'
import { ConsultaFalhou, ListaCarregando, Passo } from './Passo'

export type EscopoDeHorario = { serviceIds: string[]; petId: string; professionalId: string | null; rescheduling: string | null }

/**
 * Quando? Grade de 4 semanas (7 colunas, dia sem horário em cinza) e, embaixo, os horários do dia escolhido em 3 colunas. As 4
 * semanas vêm numa consulta só, com os horários de cada dia: trocar de dia é instantâneo; só trocar de bloco vai ao servidor.
 */
export function PassoHorario(p: {
  consultas: Consultas
  today: string
  escopo: EscopoDeHorario
  date: string | null
  /** Dia a mostrar primeiro quando nada foi escolhido (o dia atual do horário, ao remarcar). */
  preferido?: string | null
  startsAt: string | null
  aviso: string | null
  sugestoes: Sugestao[]
  onDia: (date: string) => void
  onHorario: (iso: string, label: string) => void
}) {
  const chave = `${p.escopo.serviceIds.join(',')}|${p.escopo.petId}|${p.escopo.professionalId ?? ''}|${p.escopo.rescheduling ?? ''}`
  // Mudou o que a agenda depende (pet, serviços, profissional): recomeça do primeiro bloco.
  return <Corpo key={chave} {...p} />
}

function Corpo({ consultas, today, escopo, date, preferido, startsAt, aviso, sugestoes, onDia, onHorario }: Parameters<typeof PassoHorario>[0]) {
  const chaveIds = escopo.serviceIds.join(',')
  const { petId, professionalId, rescheduling } = escopo
  // O bloco começa hoje, ou no dia escolhido antes (voltar do Confirmar mostra o mesmo bloco).
  const [from, setFrom] = useState(date ?? today)
  const buscar = useCallback(
    () => consultas.semanas({ from, serviceIds: chaveIds === '' ? [] : chaveIds.split(','), petId, professionalId, rescheduling }),
    [consultas, from, chaveIds, petId, professionalId, rescheduling],
  )
  const semanas = useConsulta(buscar)

  // Enquanto o próximo bloco carrega, o anterior fica na tela (esmaecido) em vez de piscar o esqueleto.
  const [visto, setVisto] = useState<SemanasLivres | null>(null)
  const pronto = semanas.pedido?.ok ? semanas.pedido : null
  if (pronto !== null && pronto !== visto) setVisto(pronto)
  const bloco = pronto ?? visto
  const carregando = semanas.pedido === null

  const dias = bloco?.dias ?? []
  const livres = dias.filter((d) => d.horarios.length > 0)
  const naGrade = (d: string | null | undefined) => (d ? livres.find((x) => x.date === d) : undefined)
  const ativo = naGrade(date) ?? naGrade(preferido) ?? livres[0] ?? null

  function escolher(iso: string, label: string) {
    if (ativo !== null && ativo.date !== date) onDia(ativo.date)
    onHorario(iso, label)
  }

  return (
    <Passo id="horario" title="Quando?">
      {aviso ? (
        <div role="alert" className="af-cl-flow__notice">
          <p className="af-cl-quiz__error">
            <CircleAlert size={16} aria-hidden="true" />
            <span>{aviso}</span>
          </p>
          {sugestoes.length > 0 ? (
            <>
              <p className="af-cl-flow__suggest">Que tal um destes?</p>
              <div className="af-cl-quiz__chips">
                {sugestoes.map((s) => (
                  <button key={s.iso} type="button" className="af-cl-chip af-tabular" onClick={() => onHorario(s.iso, s.label)}>
                    {s.date !== '' && s.date !== ativo?.date ? `${s.label} (${s.date.slice(8, 10)}/${s.date.slice(5, 7)})` : s.label}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {bloco === null && semanas.pedido === null ? (
        <ListaCarregando linhas={3} />
      ) : semanas.pedido !== null && !semanas.pedido.ok ? (
        <ConsultaFalhou message={semanas.pedido.message} onTentar={semanas.tentar} />
      ) : bloco !== null && dias.length === 0 ? (
        <p className="af-cl-flow__empty" role="status">
          Sem horários nos próximos dias. Fale com a loja.
        </p>
      ) : bloco !== null ? (
        <div className="af-cl-when">
          <SlotCalendar
            days={dias.map((d) => ({ date: d.date, times: d.horarios }))}
            today={today}
            value={ativo?.date ?? null}
            onChange={onDia}
            onPrev={bloco.anterior === null ? undefined : () => setFrom(bloco.anterior ?? today)}
            onNext={bloco.proximo === null ? undefined : () => setFrom(bloco.proximo ?? today)}
            loading={carregando}
          />
          {carregando ? null : ativo === null ? (
            <p className="af-cl-flow__empty" role="status">
              {bloco.proximo === null ? 'Sem horários livres nestes dias. Fale com a loja.' : 'Sem horários livres nestes dias. Veja as próximas semanas.'}
            </p>
          ) : (
            <SlotGrid date={ativo.date} times={ativo.horarios} value={startsAt} onChange={(iso) => escolher(iso, ativo.horarios.find((h) => h.iso === iso)?.label ?? '')} />
          )}
        </div>
      ) : null}
    </Passo>
  )
}
