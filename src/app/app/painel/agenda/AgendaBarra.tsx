'use client'
import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarPlus, CalendarX2, ChevronLeft, ChevronRight } from 'lucide-react'
import type { AgendaPage } from '@/server/domain/scheduling/agenda-page'
import { Avatar, Button, NavTabs } from '@/ui/components'
import { cx } from '@/ui/components/cx'
import { formatLongDate, formatShortDayMonth, shortDate, weekdayName } from '@/ui/format'
import { agendaHref, alternarProfissional } from './agenda-href'
import type { AgendaEstado } from './agenda-href'

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const PLURAL = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** O que a barra mostra: a visão efetiva (no celular a semana em grade vira a lista da semana) e a data, que vêm da página. */
export type EstadoBarra = { visao: 'dia' | 'semana' | 'lista'; lista: 'dia' | 'semana' }

/** A faixa da semana: sete pílulas com o dia, o número e quantos atendimentos há. No celular rola e centraliza o dia escolhido. */
function FaixaDaSemana({ page, href }: { page: AgendaPage; href: (data: string) => string }) {
  const faixa = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = faixa.current
    const atual = el?.querySelector<HTMLElement>('[aria-current="date"]')
    if (!el || !atual || el.scrollWidth <= el.clientWidth) return
    el.scrollLeft = atual.offsetLeft - (el.clientWidth - atual.offsetWidth) / 2
  }, [page.date])
  return (
    <div ref={faixa} className="af-strip" role="group" aria-label="Dias da semana">
      {page.strip.map((d) => (
        <Link key={d.date} href={href(d.date)} className={cx('af-strip__day', d.isToday && 'af-strip__day--today', d.closed && 'af-strip__day--closed')} aria-current={d.date === page.date ? 'date' : undefined} aria-label={`${weekdayName(d.weekday)}, ${shortDate(d.date)}: ${d.count === 0 ? 'nenhum atendimento' : PLURAL(d.count, 'atendimento', 'atendimentos')}${d.closed ? ', fechado' : ''}`}>
          <span className="af-strip__wd">{weekdayName(d.weekday).slice(0, 3)}</span>
          <span className="af-strip__num">{Number(d.date.slice(8, 10))}</span>
          <span className="af-strip__count">{d.count > 0 ? d.count : ''}</span>
        </Link>
      ))}
    </div>
  )
}

/**
 * A barra da agenda: ‹ data › com o seletor de data invisível sobre o título, Hoje, Dia | Semana | Lista (e Dia | Semana
 * dentro da lista), a faixa da semana, os profissionais, Cancelados, o resumo e, no computador, Marcar e Bloquear. Tudo é
 * link: a URL manda no que se vê.
 */
export function AgendaBarra({
  page,
  estado,
  desktop,
  profissionalPlural,
  podeBloquear,
  onMarcar,
  onBloquear,
}: {
  page: AgendaPage
  estado: EstadoBarra
  desktop: boolean
  profissionalPlural: string
  podeBloquear: boolean
  onMarcar: () => void
  onBloquear: () => void
}) {
  const router = useRouter()
  const base: AgendaEstado = { visao: estado.visao, data: page.date, lista: estado.lista, profissionais: page.selected, cancelados: page.showCanceled, unidade: page.unitId }
  const href = (o: Partial<AgendaEstado>) => agendaHref({ ...base, ...o })
  const porSemana = estado.visao === 'semana' || (estado.visao === 'lista' && estado.lista === 'semana')
  const hojeNaTela = porSemana ? page.today >= page.weekStart && page.today <= page.weekEnd : page.date === page.today
  const longo = porSemana ? `Semana de ${shortDate(page.weekStart)} a ${shortDate(page.weekEnd)}` : capital(formatLongDate(page.date).replace('-feira', ''))
  const curto = porSemana ? `${shortDate(page.weekStart)} a ${shortDate(page.weekEnd)}` : capital(formatShortDayMonth(page.date))
  const resumo = page.summary
  const comFaixa = estado.visao === 'dia' || (estado.visao === 'lista' && estado.lista === 'dia')

  return (
    <div className="af-bar">
      <div className="af-bar__nav">
        <Link href={href({ data: page.prevDate })} className="af-bar__arrow" aria-label={porSemana ? 'Semana anterior' : 'Dia anterior'}>
          <ChevronLeft size={20} aria-hidden="true" />
        </Link>
        <h2 className="af-bar__title">
          <span aria-hidden="true" className="af-bar__long">{longo}</span>
          <span aria-hidden="true" className="af-bar__short">{curto}</span>
          <span className="af-sr">{longo}</span>
          <input
            type="date"
            className="af-bar__date"
            aria-label="Escolher a data"
            value={page.date}
            onChange={(e) => {
              if (e.target.value !== '') router.push(href({ data: e.target.value }))
            }}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker()
              } catch {
                // sem seletor nativo (jsdom, navegador antigo): o campo continua digitável
              }
            }}
          />
        </h2>
        <Link href={href({ data: page.nextDate })} className="af-bar__arrow" aria-label={porSemana ? 'Próxima semana' : 'Próximo dia'}>
          <ChevronRight size={20} aria-hidden="true" />
        </Link>
        <Link href={href({ data: page.today })} className={cx('af-bar__today', hojeNaTela && 'af-bar__today--on')} aria-current={hojeNaTela ? 'date' : undefined}>
          Hoje
        </Link>
        <NavTabs
          className="af-bar__views"
          label="Visão da agenda"
          items={[
            { id: 'dia', label: 'Dia', href: href({ visao: 'dia' }), active: estado.visao === 'dia' },
            ...(desktop ? [{ id: 'semana', label: 'Semana', href: href({ visao: 'semana' }), active: estado.visao === 'semana' }] : []),
            { id: 'lista', label: 'Lista', href: href({ visao: 'lista' }), active: estado.visao === 'lista' },
          ]}
        />
      </div>


      {comFaixa ? <FaixaDaSemana page={page} href={(data) => href({ data })} /> : null}

      <div className="af-bar__filters">
        {estado.visao === 'lista' ? (
          <NavTabs
            className="af-bar__sub"
            label="Período da lista"
            items={[
              { id: 'dia', label: 'Só o dia', href: href({ lista: 'dia' }), active: estado.lista === 'dia' },
              { id: 'semana', label: 'Semana toda', href: href({ lista: 'semana' }), active: estado.lista === 'semana' },
            ]}
          />
        ) : null}
        {page.units.length > 1 ? (
          <div className="af-bar__chips" role="group" aria-label="Unidade">
            <Link href={href({ unidade: null, profissionais: [] })} className={cx('af-pchip af-pchip--plain', page.unitId === null && 'af-pchip--on')} aria-current={page.unitId === null ? 'true' : undefined}>
              Todas as unidades
            </Link>
            {page.units.map((u) => (
              <Link key={u.id} href={href({ unidade: u.id, profissionais: [] })} className={cx('af-pchip af-pchip--plain', page.unitId === u.id && 'af-pchip--on')} aria-current={page.unitId === u.id ? 'true' : undefined}>
                {u.name}
              </Link>
            ))}
          </div>
        ) : null}
        {page.scope === 'all' && page.professionals.length > 1 ? (
          <div className="af-bar__chips" role="group" aria-label={profissionalPlural}>
            {page.professionals.map((p) => {
              const escolhido = page.selected.includes(p.id)
              return (
                <Link key={p.id} href={href({ profissionais: alternarProfissional(page.selected, p.id) })} className={cx('af-pchip', (escolhido || page.selected.length === 0) && 'af-pchip--on')} aria-current={escolhido ? 'true' : undefined}>
                  <span className="af-pchip__dot" style={{ background: `var(--af-pc-${p.colorIndex % 8})` }} aria-hidden="true" />
                  <Avatar name={p.name} src={p.avatarUrl} size="sm" />
                  <span className="af-pchip__name">{p.name}</span>
                </Link>
              )
            })}
          </div>
        ) : null}
        <Link href={href({ cancelados: !page.showCanceled })} className={cx('af-pchip af-pchip--plain', page.showCanceled && 'af-pchip--on')} aria-current={page.showCanceled ? 'true' : undefined}>
          Cancelados
        </Link>
      </div>

      <div className="af-bar__foot">
        <p className="af-bar__summary">
          {PLURAL(resumo.booked, 'marcado', 'marcados')} · {PLURAL(resumo.completed, 'concluído', 'concluídos')} · {PLURAL(resumo.free, 'livre', 'livres')} · {PLURAL(resumo.blocks, 'bloqueio', 'bloqueios')}
        </p>
        <div className="af-bar__actions">
          <Button variant="primary" icon={<CalendarPlus size={18} />} onClick={onMarcar}>
            Marcar horário
          </Button>
          {podeBloquear ? (
            <Button variant="secondary" icon={<CalendarX2 size={18} />} onClick={onBloquear}>
              Bloquear
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
