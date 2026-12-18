'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { AgendaPage } from '@/server/domain/scheduling/agenda-page'
import { AgendaGrid, Card, EmptyState, LinkButton, ToastProvider, isPastMinute, labelOfMinute, useDesktop } from '@/ui/components'
import { shiftDate } from '@/shared/local-date-pt'
import { agendaHref } from './agenda-href'
import { AgendaBarra } from './AgendaBarra'
import { AgendaFab } from './AgendaFab'
import { AgendaLista } from './AgendaLista'
import { AppointmentSheet, DecisaoDialog } from './AppointmentSheet'
import type { Decisao } from './AppointmentSheet'
import { BlockSheet } from './BlockSheet'
import type { BloqueioPrefill } from './BlockSheet'
import { BlocoSheet } from './BlocoSheet'
import type { BloqueioAberto } from './BlocoSheet'
import { BookingSheet } from './BookingSheet'
import type { Prefill, TermosAgenda } from './BookingSheet'
import { ConfirmarRemarcacao } from './ConfirmarRemarcacao'
import type { AlvoRemarcar } from './ConfirmarRemarcacao'
import { QuickMenu } from './QuickMenu'
import type { Rapido } from './QuickMenu'
import { RescheduleSheet } from './RescheduleSheet'
import { colunasDaSemana, colunasDoDia, porProfissional } from './grid-columns'

type Aberta =
  | { tipo: 'marcar'; prefill: Prefill }
  | { tipo: 'bloquear'; prefill: BloqueioPrefill | null }
  | { tipo: 'ficha'; id: string }
  | { tipo: 'remarcar'; id: string }
  | { tipo: 'confirmar'; alvo: AlvoRemarcar }
  | { tipo: 'bloqueio'; bloqueio: BloqueioAberto }
  | { tipo: 'decidir'; id: string; decisao: Decisao }
  | null

/** O fim de um bloqueio no minuto `fimMin`, limitado ao fim do dia: 24:00 vai como 00:00 do dia seguinte. */
const fimDoBloqueio = (data: string, fimMin: number): { endDate: string; endTime: string } =>
  fimMin >= 1440 ? { endDate: shiftDate(data, 1), endTime: '00:00' } : { endDate: data, endTime: labelOfMinute(fimMin) }

/**
 * A tela da agenda: barra (data, visão, profissionais, resumo), a grade de Dia ou Semana ou a lista, o menu rápido da área
 * vazia e as folhas de marcar, bloquear e abrir a ficha. As ações revalidam a página; o que muda chega de novo como propriedade.
 */
export function AgendaPainel({
  page,
  termos,
  abrir,
  agendamento = null,
  podeBloquear,
  podeCadastrar,
  podeEquipe = false,
}: {
  page: AgendaPage
  termos: TermosAgenda
  abrir: 'marcar' | 'bloquear' | null
  /** `?ag=<id>`: abre a ficha deste agendamento (o link do evento no Google). Se a pessoa não o vê, só o dia abre. */
  agendamento?: string | null
  podeBloquear: boolean
  podeCadastrar: boolean
  /** Quem gerencia a equipe vê o atalho para cadastrar o primeiro profissional. */
  podeEquipe?: boolean
}) {
  const router = useRouter()
  const desktop = useDesktop()
  // No celular não há semana em grade: a semana vira a lista da semana.
  const visao = page.view === 'semana' && !desktop ? 'lista' : page.view
  const lista = page.view === 'semana' ? 'semana' : page.listRange
  const donoDaVaga = page.scope === 'own' ? (page.ownProfessionalId ?? '') : page.selected.length === 1 ? (page.selected[0] ?? '') : ''
  const prefillBase: Prefill = { professionalId: donoDaVaga, date: visao === 'dia' || page.date >= page.today ? page.date : page.today, time: '' }
  const [pedida, setAberta] = useState<Aberta>(
    abrir === 'marcar' ? { tipo: 'marcar', prefill: prefillBase } : abrir === 'bloquear' && podeBloquear ? { tipo: 'bloquear', prefill: null } : agendamento !== null && page.details[agendamento] ? { tipo: 'ficha', id: agendamento } : null,
  )
  const [rapido, setRapido] = useState<Rapido | null>(null)
  // O que a folha aberta mostra pode sumir da página (cancelado sem o chip Cancelados): então ela fecha de vez, sem voltar depois.
  const idAberto = pedida === null ? null : pedida.tipo === 'confirmar' ? pedida.alvo.id : 'id' in pedida ? pedida.id : null
  const aberta = idAberto !== null && !page.details[idAberto] ? null : pedida
  if (aberta !== pedida) setAberta(null)

  const href = (o: { visao?: 'dia' | 'semana' | 'lista'; data?: string }) => agendaHref({ visao, data: page.date, lista, profissionais: page.selected, cancelados: page.showCanceled, unidade: page.unitId, ...o })
  const fechar = () => {
    setAberta(null)
    if (abrir !== null || agendamento !== null) router.replace(href({}))
  }

  if (page.unlinked) {
    return (
      <Card as="section" aria-label="Agenda">
        <EmptyState title="Seu acesso ainda não tem ficha" description={`Peça ao dono da conta para ligar seu acesso a uma ficha de ${termos.professionalSingular.toLowerCase()}. Depois disso, a sua agenda aparece aqui.`} />
      </Card>
    )
  }

  const emGrade = visao === 'dia' || visao === 'semana'
  const colunas = visao === 'semana' ? colunasDaSemana(page) : visao === 'dia' ? colunasDoDia(page) : []
  const nomeDe = (id: string | null) => page.professionals.find((p) => p.id === id)?.name ?? null
  const detalhe = aberta?.tipo === 'ficha' ? (page.details[aberta.id] ?? null) : null
  const decidindo = aberta?.tipo === 'decidir' ? (page.details[aberta.id] ?? null) : null
  const marcar = () => setAberta({ tipo: 'marcar', prefill: prefillBase })
  const bloquear = () => setAberta({ tipo: 'bloquear', prefill: null })

  const vaga = (q: Rapido): Prefill => ({ professionalId: q.professionalId ?? '', date: q.date, time: q.time })

  return (
    <ToastProvider>
      <div className="af-agenda">
        <Card as="section" aria-label="Escolher o que ver" className="af-agenda__bar">
          <AgendaBarra page={page} estado={{ visao, lista }} desktop={desktop} profissionalPlural={termos.professionalPlural} podeBloquear={podeBloquear} onMarcar={marcar} onBloquear={bloquear} />
        </Card>

        <AgendaFab onMarcar={marcar} onBloquear={podeBloquear ? bloquear : undefined} />

        {emGrade && page.grid ? (
          <Card as="section" aria-label={visao === 'dia' ? 'Agenda do dia' : 'Agenda da semana'} className="af-agenda__card">
            {visao === 'dia' && page.closed.closed ? <p className="af-planner__warn">Dia fechado{page.closed.reason ? `: ${page.closed.reason}` : ''}. Você ainda pode marcar, se precisar.</p> : null}
            {colunas.length === 0 ? (
              <EmptyState
                title={`Nenhum ${termos.professionalSingular.toLowerCase()} na agenda deste dia`}
                description={podeEquipe ? 'Cadastre quem atende para abrir a agenda e marcar horários.' : 'Quem gerencia a equipe cadastra quem atende. Depois a agenda abre.'}
                {...(podeEquipe
                  ? {
                      action: (
                        <LinkButton href="/painel/equipe/novo" variant="primary">
                          Cadastrar {termos.professionalSingular.toLowerCase()}
                        </LinkButton>
                      ),
                    }
                  : {})}
              />
            ) : (
              <AgendaGrid
                columns={colunas}
                view={visao === 'semana' ? 'semana' : 'dia'}
                startMin={page.grid.startMin}
                endMin={page.grid.endMin}
                hours={page.grid.hours}
                nowMin={page.grid.nowMin}
                step={page.step}
                byProfessional={porProfissional(page)}
                canCross={visao === 'semana' || page.scope === 'all'}
                canSelect={podeBloquear}
                label={visao === 'dia' ? `Agenda do dia ${page.date}` : `Agenda da semana de ${page.weekStart} a ${page.weekEnd}`}
                scrollKey={`${visao}-${page.date}`}
                marker={rapido ? { colKey: visao === 'dia' ? (rapido.professionalId ?? '') : rapido.date, startMin: rapido.startMin } : null}
                {...(desktop
                  ? {
                      onMove: (id: string, alvo: { columnId: string; startMin: number }) => {
                        const slip = colunas.flatMap((c) => c.slips).find((s) => s.id === id)
                        const profissional = visao === 'dia' ? alvo.columnId : (slip?.professionalId ?? '')
                        setAberta({ tipo: 'confirmar', alvo: { id, professionalId: profissional, professionalName: nomeDe(profissional) ?? '', date: visao === 'dia' ? page.date : alvo.columnId, startLabel: labelOfMinute(alvo.startMin) } })
                      },
                    }
                  : {})}
                onOpenSlip={(id) => setAberta({ tipo: 'ficha', id })}
                onOpenBlock={(id, coluna) => {
                  const b = coluna.blocks.find((x) => x.id === id)
                  if (b) setAberta({ tipo: 'bloqueio', bloqueio: { id, ...b.real, label: b.label, professionalName: nomeDe(b.professionalId) } })
                }}
                onEmptyClick={({ column, minute, x, y }) => {
                  const profissional = column.professionalId ?? (donoDaVaga || null)
                  setRapido({ x, y, date: column.date, startMin: minute, time: labelOfMinute(minute), professionalId: profissional, professionalName: nomeDe(profissional), past: isPastMinute(column.date, minute, page.today, page.grid?.nowMin ?? null) })
                }}
                onSelectRange={({ column, startMin, endMin }) =>
                  setAberta({ tipo: 'bloquear', prefill: { professionalId: column.professionalId ?? donoDaVaga, date: column.date, startTime: labelOfMinute(startMin), ...fimDoBloqueio(column.date, endMin) } })
                }
                onHeaderClick={(coluna) => router.push(href({ visao: 'dia', data: coluna.date }))}
                onBlockDay={podeBloquear ? (c) => setAberta({ tipo: 'bloquear', prefill: { professionalId: c.professionalId ?? donoDaVaga, date: c.date, startTime: '00:00', endDate: shiftDate(c.date, 1), endTime: '00:00' } }) : undefined}
              />
            )}
          </Card>
        ) : null}

        {visao === 'lista' ? (
          <Card as="section" aria-label="Lista da agenda" className="af-agenda__card">
            <AgendaLista
              page={page}
              porProfissional={porProfissional(page)}
              onOpen={(id) => setAberta({ tipo: 'ficha', id })}
              onDecidir={(id, decisao) => setAberta({ tipo: 'decidir', id, decisao })}
              onOpenBlock={(id, date) => {
                const dia = page.list.find((d) => d.date === date)
                const b = dia?.blocks.find((x) => x.id === id)
                if (b) setAberta({ tipo: 'bloqueio', bloqueio: { id, ...b.real, label: b.label, professionalName: b.professionalName } })
              }}
            />
          </Card>
        ) : null}

        <QuickMenu
          quick={rapido}
          desktop={desktop}
          podeBloquear={podeBloquear}
          onClose={() => setRapido(null)}
          onNovo={(q) => {
            setRapido(null)
            setAberta({ tipo: 'marcar', prefill: vaga(q) })
          }}
          onBloquear={(q) => {
            setRapido(null)
            setAberta({ tipo: 'bloquear', prefill: { professionalId: q.professionalId ?? '', date: q.date, startTime: q.time, ...fimDoBloqueio(q.date, q.startMin + 60) } })
          }}
        />
        <BookingSheet open={aberta?.tipo === 'marcar'} onClose={fechar} page={page} prefill={aberta?.tipo === 'marcar' ? aberta.prefill : prefillBase} termos={termos} podeCadastrar={podeCadastrar} />
        {podeBloquear ? <BlockSheet open={aberta?.tipo === 'bloquear'} onClose={fechar} page={page} professionalSingular={termos.professionalSingular} prefill={aberta?.tipo === 'bloquear' ? aberta.prefill : null} /> : null}
        <BlocoSheet bloqueio={aberta?.tipo === 'bloqueio' ? aberta.bloqueio : null} podeRemover={podeBloquear} onClose={fechar} />
        <AppointmentSheet detalhe={detalhe} page={page} onClose={fechar} onReschedule={(id) => setAberta({ tipo: 'remarcar', id })} />
        <RescheduleSheet detalhe={aberta?.tipo === 'remarcar' ? (page.details[aberta.id] ?? null) : null} page={page} professionalSingular={termos.professionalSingular} onClose={fechar} />
        <ConfirmarRemarcacao alvo={aberta?.tipo === 'confirmar' ? aberta.alvo : null} detalhe={aberta?.tipo === 'confirmar' ? (page.details[aberta.alvo.id] ?? null) : null} onClose={fechar} />
        {decidindo ? <DecisaoDialog detalhe={decidindo} decisao={aberta?.tipo === 'decidir' ? aberta.decisao : null} onClose={fechar} onDone={fechar} /> : null}
      </div>
    </ToastProvider>
  )
}
