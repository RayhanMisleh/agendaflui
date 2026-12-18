'use client'
import { useCallback, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { SlotCalendar } from '@/ui/components'
import { formatLongDate } from '@/ui/format'
import { periodoDe, type Periodo, type Sugestao } from '../fluxo'
import type { DiaLivre } from '../consultas'
import type { Consultas } from '../tipos'
import { useConsulta } from '../use-consulta'
import { Bloco, Carregando, ConsultaFalhou } from './Bloco'

export type EscopoDeHorario = { serviceIds: string[]; petId: string; professionalId: string | null; rescheduling: string | null; unitId?: string | null }

const PERIODOS: Periodo[] = ['Manhã', 'Tarde', 'Noite']

/**
 * Qual dia? e Qual horário? O calendário de dias livres (28 dias por consulta, uma página; › traz os 28 seguintes, ‹ volta à página lida) e, escolhido o
 * dia, os horários dele em Manhã, Tarde e Noite. Mudou o que a agenda depende (pet, serviços, profissional) ou o horário foi
 * tomado (`rodada`): recomeça da primeira consulta.
 */
export function BlocoQuando(p: {
  consultas: Consultas
  today: string
  escopo: EscopoDeHorario
  rodada: number
  date: string | null
  startsAt: string | null
  aviso: string | null
  sugestoes: Sugestao[]
  /** O bloco do dia já estava na tela quando ela abriu (remarcar): não rola até ele. */
  rolarDia: boolean
  /** O dia surge logo abaixo dos serviços (um só profissional): rola só o necessário. */
  perto?: boolean
  onDia: (date: string) => void
  onHorario: (iso: string, label: string) => void
}) {
  const chave = `${p.escopo.serviceIds.join(',')}|${p.escopo.petId}|${p.escopo.professionalId ?? ''}|${p.escopo.rescheduling ?? ''}|${p.escopo.unitId ?? ''}|${String(p.rodada)}`
  return <Corpo key={chave} {...p} />
}

type Acumulado = { levas: { from: string; dias: DiaLivre[] }[]; proximo: string | null }

function Corpo({ consultas, today, escopo, date, startsAt, aviso, sugestoes, rolarDia, perto = false, onDia, onHorario }: Parameters<typeof BlocoQuando>[0]) {
  const chaveIds = escopo.serviceIds.join(',')
  const { petId, professionalId, rescheduling, unitId } = escopo
  const [from, setFrom] = useState(today)
  const buscar = useCallback(
    () => consultas.semanas({ from, serviceIds: chaveIds === '' ? [] : chaveIds.split(','), petId, professionalId, rescheduling, unitId: unitId ?? null }),
    [consultas, from, chaveIds, petId, professionalId, rescheduling, unitId],
  )
  const semanas = useConsulta(buscar)

  // Cada leva de 28 dias que chega vira uma página do calendário (uma vez só) e passa a ser a mostrada.
  const [acum, setAcum] = useState<Acumulado>({ levas: [], proximo: null })
  const [pagina, setPagina] = useState(0)
  const pronto = semanas.pedido?.ok ? semanas.pedido : null
  const lida = acum.levas.some((l) => l.from === from)
  if (pronto !== null && !lida) {
    setAcum({ levas: [...acum.levas, { from, dias: pronto.dias }], proximo: pronto.proximo })
    setPagina(acum.levas.length)
  }

  // O dia escolhido (ou o da sugestão) pode estar além da leitura: segue lendo até a leva que o contém.
  if (date !== null && lida && acum.proximo !== null && date >= acum.proximo) setFrom(acum.proximo)

  // Dia novo numa leva já lida: o calendário vai à página dele.
  const [vista, setVista] = useState(date)
  if (date !== vista) {
    setVista(date)
    const alvo = acum.levas.findIndex((l) => l.dias.some((d) => d.date === date))
    if (alvo >= 0) setPagina(alvo)
  }

  const dias = acum.levas[pagina]?.dias ?? []
  const livres = acum.levas.flatMap((l) => l.dias).filter((d) => d.horarios.length > 0)
  const ativo = date === null ? null : (livres.find((d) => d.date === date) ?? null)
  const carregando = semanas.pedido === null
  const primeiraVez = acum.levas.length === 0
  const haMais = pagina < acum.levas.length - 1 || acum.proximo !== null

  return (
    <>
      <Bloco id="dia" title="Qual dia?" rolar={rolarDia} perto={perto}>
        {primeiraVez && carregando ? (
          <Carregando altura="4rem" />
        ) : semanas.pedido !== null && !semanas.pedido.ok ? (
          <ConsultaFalhou message={semanas.pedido.message} onTentar={semanas.tentar} />
        ) : livres.length === 0 && acum.proximo === null ? (
          <p className="af-cl-casc__empty" role="status">
            Sem horários nos próximos dias. Fale com a loja.
          </p>
        ) : (
          <>
            <SlotCalendar
              days={dias.map((d) => ({ date: d.date, times: d.horarios.map((h) => ({ iso: h.iso, label: h.label })) }))}
              today={today}
              value={ativo?.date ?? null}
              onChange={onDia}
              onPrev={pagina > 0 ? () => setPagina(pagina - 1) : undefined}
              onNext={haMais ? () => (pagina < acum.levas.length - 1 ? setPagina(pagina + 1) : setFrom(acum.proximo ?? today)) : undefined}
              loading={carregando}
            />
            {dias.every((d) => d.horarios.length === 0) ? (
              <p className="af-cl-casc__empty" role="status">
                {haMais ? 'Sem horários livres nestes dias. Veja as próximas datas.' : 'Sem horários livres nestes dias. Veja as datas anteriores.'}
              </p>
            ) : null}
          </>
        )}
      </Bloco>
      {ativo !== null || aviso ? (
        <Bloco id="horario" title="Qual horário?" {...(ativo ? { hint: formatLongDate(ativo.date) } : {})}>
          {aviso ? (
            <div role="alert" className="af-cl-casc__notice">
              <p className="af-cl-casc__error">
                <CircleAlert size={16} aria-hidden="true" />
                <span>{aviso}</span>
              </p>
              {sugestoes.length > 0 ? (
                <>
                  <p className="af-cl-casc__suggest">Que tal um destes?</p>
                  <div className="af-cl-casc__times">
                    {sugestoes.map((s) => (
                      <button key={s.iso} type="button" className="af-cl-time af-tabular" onClick={() => onHorario(s.iso, s.label)}>
                        {s.date !== '' && s.date !== ativo?.date ? `${s.label} (${s.date.slice(8, 10)}/${s.date.slice(5, 7)})` : s.label}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
          {PERIODOS.map((periodo) => {
            const doPeriodo = (ativo?.horarios ?? []).filter((h) => periodoDe(h.label) === periodo)
            return doPeriodo.length === 0 ? null : (
              <div key={periodo} role="group" aria-label={periodo} className="af-cl-casc__period">
                <h4 className="af-cl-casc__periodname">{periodo}</h4>
                <div className="af-cl-casc__times">
                  {doPeriodo.map((h) => (
                    <button key={h.iso} type="button" className="af-cl-time af-tabular" aria-pressed={h.iso === startsAt} onClick={() => onHorario(h.iso, h.label)}>
                      {h.label}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </Bloco>
      ) : null}
    </>
  )
}
