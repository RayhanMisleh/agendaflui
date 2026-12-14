'use client'
import { useRef, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { dayNumber, formatLongDate, formatMonthSpan, weekdayIndex } from '@/shared/local-date-pt'
import { cx } from './cx'

export type SlotCalendarTime = { iso: string; label: string }
export type SlotCalendarDay = { date: string; times: SlotCalendarTime[] }

const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const

/**
 * Grade de dias do Agendar: 7 colunas que começam no dia da semana do primeiro dia mostrado (como "Ter Qua Qui…" quando hoje
 * é terça), o nome do dia em cima. Dia sem horário fica cinza e não se escolhe. As setas andam pelos dias livres (esquerda e
 * direita um dia, cima e baixo uma semana). `onPrev`/`onNext` trocam a leva de dias mostrada; sem eles o botão fica desligado.
 */
export function SlotCalendar(p: {
  days: SlotCalendarDay[]
  today: string
  value: string | null
  onChange: (date: string) => void
  onPrev?: (() => void) | undefined
  onNext?: (() => void) | undefined
  loading?: boolean
}) {
  const refs = useRef(new Map<string, HTMLButtonElement>())
  const primeiro = p.days[0]?.date ?? null
  const ultimo = p.days.at(-1)?.date ?? null
  const livres = p.days.filter((d) => d.times.length > 0)
  const entrada = p.value !== null && livres.some((d) => d.date === p.value) ? p.value : (livres[0]?.date ?? null)
  const cabecalho = primeiro === null ? [] : Array.from({ length: 7 }, (_, i) => SEMANA[(weekdayIndex(primeiro) + i) % 7] ?? '')

  const mover = (e: KeyboardEvent, passo: number) => {
    const atual = p.value ?? entrada
    if (atual === null) return
    const alvo = passo > 0 ? livres.find((d) => dayNumber(d.date) >= dayNumber(atual) + passo) : [...livres].reverse().find((d) => dayNumber(d.date) <= dayNumber(atual) + passo)
    if (!alvo) return
    e.preventDefault()
    p.onChange(alvo.date)
    refs.current.get(alvo.date)?.focus()
  }

  return (
    <div className={cx('af-cal', p.loading && 'is-loading')} aria-busy={p.loading || undefined}>
      <div className="af-cal__head">
        <button type="button" className="af-cal__nav" aria-label="Datas anteriores" disabled={!p.onPrev || p.loading} onClick={p.onPrev}>
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <p className="af-cal__month" aria-live="polite">
          {primeiro && ultimo ? formatMonthSpan(primeiro, ultimo) : ''}
        </p>
        <button type="button" className="af-cal__nav" aria-label="Próximas datas" disabled={!p.onNext || p.loading} onClick={p.onNext}>
          <ChevronRight size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="af-cal__week" aria-hidden="true">
        {cabecalho.map((w, i) => (
          <span key={`${w}-${String(i)}`}>{w}</span>
        ))}
      </div>
      <div
        className="af-cal__grid"
        role="radiogroup"
        aria-label="Dia"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') mover(e, 1)
          else if (e.key === 'ArrowLeft') mover(e, -1)
          else if (e.key === 'ArrowDown') mover(e, 7)
          else if (e.key === 'ArrowUp') mover(e, -7)
        }}
      >
        {p.days.map((d) => {
          const livre = d.times.length > 0
          const marcado = d.date === p.value
          const dia = d.date.slice(8, 10)
          const hoje = d.date === p.today
          return (
            <button
              key={d.date}
              ref={(el) => {
                if (el) refs.current.set(d.date, el)
                else refs.current.delete(d.date)
              }}
              type="button"
              role="radio"
              aria-checked={marcado}
              aria-disabled={!livre || undefined}
              aria-label={`${formatLongDate(d.date)}${hoje ? ', hoje' : ''}${livre ? '' : ', sem horário'}`}
              tabIndex={d.date === entrada ? 0 : -1}
              className={cx('af-cal__day', marcado && 'is-selected', !livre && 'is-off', hoje && 'is-today')}
              onClick={() => {
                if (livre) p.onChange(d.date)
              }}
            >
              {dia}
            </button>
          )
        })}
      </div>
    </div>
  )
}
