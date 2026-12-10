'use client'
import { useCallback, useEffect, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { Carrossel } from '@/ui/components'
import { formatDayChip, formatLongDate } from '@/ui/format'
import { periodoDe, type Periodo, type Sugestao } from '../fluxo'
import type { DiaLivre } from '../consultas'
import type { Consultas } from '../tipos'
import { useConsulta } from '../use-consulta'
import { Bloco, Carregando, ConsultaFalhou } from './Bloco'

export type EscopoDeHorario = { serviceIds: string[]; petId: string; professionalId: string | null; rescheduling: string | null }

const PERIODOS: Periodo[] = ['Manhã', 'Tarde', 'Noite']

/**
 * Qual dia? e Qual horário? Os dias livres numa faixa (28 dias por consulta; "Mais datas" traz os 28 seguintes) e, escolhido o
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
  const chave = `${p.escopo.serviceIds.join(',')}|${p.escopo.petId}|${p.escopo.professionalId ?? ''}|${p.escopo.rescheduling ?? ''}|${String(p.rodada)}`
  return <Corpo key={chave} {...p} />
}

type Acumulado = { dias: DiaLivre[]; proximo: string | null; lidos: string[] }

function Corpo({ consultas, today, escopo, date, startsAt, aviso, sugestoes, rolarDia, perto = false, onDia, onHorario }: Parameters<typeof BlocoQuando>[0]) {
  const chaveIds = escopo.serviceIds.join(',')
  const { petId, professionalId, rescheduling } = escopo
  const [from, setFrom] = useState(today)
  const buscar = useCallback(
    () => consultas.semanas({ from, serviceIds: chaveIds === '' ? [] : chaveIds.split(','), petId, professionalId, rescheduling }),
    [consultas, from, chaveIds, petId, professionalId, rescheduling],
  )
  const semanas = useConsulta(buscar)

  // Cada bloco de 28 dias que chega entra na faixa (uma vez só: `lidos`).
  const [acum, setAcum] = useState<Acumulado>({ dias: [], proximo: null, lidos: [] })
  const pronto = semanas.pedido?.ok ? semanas.pedido : null
  if (pronto !== null && !acum.lidos.includes(from)) setAcum({ dias: [...acum.dias, ...pronto.dias], proximo: pronto.proximo, lidos: [...acum.lidos, from] })

  // O dia escolhido (ou o da sugestão) pode estar além da primeira leva: segue lendo até a leva que o contém.
  const proximo = acum.proximo
  const lido = acum.lidos.includes(from)
  useEffect(() => {
    if (date !== null && lido && proximo !== null && date >= proximo) setFrom(proximo)
  }, [date, lido, proximo])

  const livres = acum.dias.filter((d) => d.horarios.length > 0)
  const ativo = date === null ? null : (livres.find((d) => d.date === date) ?? null)
  const carregando = semanas.pedido === null
  const primeiraVez = acum.lidos.length === 0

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
            <Carrossel
              label="Dias com horário"
              variant="chip"
              items={[
                ...livres.map((d) => ({
                  key: d.date,
                  label: formatLongDate(d.date),
                  content: (
                    <button type="button" className="af-cl-daychip" aria-pressed={d.date === ativo?.date} aria-label={`${formatLongDate(d.date)}${d.date === today ? ', hoje' : ''}`} onClick={() => onDia(d.date)}>
                      {formatDayChip(d.date, today)}
                    </button>
                  ),
                })),
                ...(acum.proximo === null
                  ? []
                  : [
                      {
                        key: 'mais',
                        label: 'Mais datas',
                        content: (
                          <button type="button" className="af-cl-daychip af-cl-daychip--more" disabled={carregando} onClick={() => setFrom(acum.proximo ?? today)}>
                            {carregando ? 'Buscando…' : 'Mais datas'}
                          </button>
                        ),
                      },
                    ]),
              ]}
            />
            {livres.length === 0 ? (
              <p className="af-cl-casc__empty" role="status">
                Sem horários livres nestes dias. Veja mais datas.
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
