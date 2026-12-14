'use client'
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { Ban } from 'lucide-react'
import type { PageBlock, PageSlip } from '@/server/domain/scheduling/agenda-page'
import { AppointmentSlip } from './AppointmentSlip'
import { Avatar } from './Avatar'
import { cx } from './cx'
import { DropPreview } from './agenda/DropPreview'
import { boxVars, minuteAtOffset, offHours, selectionRange, snapClick } from './agenda/grid-math'
import { labelOfMinute } from './agenda/drag-math'
import { nowMinute } from './agenda/now-minute'
import { useDragReschedule } from './agenda/use-drag-reschedule'
import type { MoveTarget } from './agenda/use-drag-reschedule'

/** Uma coluna da grade: um profissional (visão dia) ou um dia (visão semana). */
export type GridColumn = {
  key: string
  date: string
  /** Visão dia: o profissional da coluna; visão semana: nulo (a coluna mistura os profissionais filtrados). */
  professionalId: string | null
  title: string
  /** Visão semana: o número do dia. */
  subtitle: string
  avatarUrl: string | null
  colorIndex: number
  isToday: boolean
  /** Sem expediente: a coluna toda hachurada. */
  closed: boolean
  inactive: boolean
  working: { startMin: number; endMin: number }[]
  slips: PageSlip[]
  blocks: PageBlock[]
}

export type GridClick = { column: GridColumn; minute: number; x: number; y: number }
export type GridRange = { column: GridColumn; startMin: number; endMin: number }

/** Quanto o ponteiro precisa andar (px) para um clique virar seleção. */
const LIMIAR = 8

/**
 * Linha do "agora": o minuto que o servidor informou mais o tempo desde que ele chegou (sem fuso no navegador). A cada minuto
 * novo vindo do servidor (revalidação), a contagem recomeça: nada de somar o tempo decorrido duas vezes.
 */
function useNowMinute(initial: number | null): number | null {
  const [relogio, setRelogio] = useState<{ initial: number | null; at: number; now: number } | null>(null)
  useEffect(() => {
    const chegada = setTimeout(() => {
      const t = performance.now()
      setRelogio({ initial, at: t, now: t })
    }, 0)
    if (initial === null) return () => clearTimeout(chegada)
    const timer = setInterval(() => setRelogio((r) => (r ? { ...r, now: performance.now() } : r)), 30_000)
    return () => {
      clearTimeout(chegada)
      clearInterval(timer)
    }
  }, [initial])
  return relogio !== null && relogio.initial === initial ? nowMinute(initial, relogio.at, relogio.now) : initial
}

type Press = { colKey: string; startY: number; startMin: number; moved: boolean; mouse: boolean }

/**
 * A grade da agenda, a mesma para Dia e Semana: coluna de horas e cabeçalho fixos, rolagem só aqui dentro, linhas de hora,
 * meia hora e 15 minutos, fora do expediente hachurado, bloqueios clicáveis, cartões lado a lado e a linha do agora. A altura
 * da hora é do CSS (`--af-ph`). Clicar na área vazia chama `onEmptyClick` com o minuto no passo da conta; arrastar nela
 * com o mouse seleciona um intervalo (`onSelectRange`); arrastar um cartão remarca (`onMove`). Nada daqui grava.
 */
export function AgendaGrid({
  columns,
  view,
  startMin,
  endMin,
  hours,
  nowMin: nowFromServer,
  step,
  byProfessional,
  canCross,
  canSelect,
  label,
  scrollKey,
  marker,
  onMove,
  onOpenSlip,
  onOpenBlock,
  onEmptyClick,
  onSelectRange,
  onHeaderClick,
  onBlockDay,
}: {
  columns: GridColumn[]
  view: 'dia' | 'semana'
  startMin: number
  endMin: number
  hours: { min: number; label: string }[]
  nowMin: number | null
  /** Passo da grade da conta, em minutos: o do clique e o do remarcar. */
  step: number
  /** Cor pelo profissional (vários na grade) em vez de pela situação. */
  byProfessional: boolean
  /** Soltar o cartão em outra coluna vale. */
  canCross: boolean
  /** Arrastar na área vazia seleciona (quem pode bloquear). */
  canSelect: boolean
  label: string
  /** Muda quando a tela troca de dia ou visão: a grade rola de novo até o que importa. */
  scrollKey: string
  /** A vaga que o menu rápido aberto está tratando. */
  marker: { colKey: string; startMin: number } | null
  /** Sem ela (celular) não há arrastar nem mover pelo teclado. */
  onMove?: ((slipId: string, target: MoveTarget) => void) | undefined
  onOpenSlip: (id: string) => void
  onOpenBlock: (blockId: string, column: GridColumn) => void
  onEmptyClick: (c: GridClick) => void
  onSelectRange: (r: GridRange) => void
  onHeaderClick: (column: GridColumn) => void
  onBlockDay?: ((column: GridColumn) => void) | undefined
}) {
  const nowMin = useNowMinute(nowFromServer)
  const scroller = useRef<HTMLDivElement>(null)
  const bodies = useRef(new Map<string, HTMLElement>())
  const press = useRef<Press | null>(null)
  const suppressClick = useRef(false)
  const [selection, setSelection] = useState<{ colKey: string; a: number; b: number } | null>(null)
  const { preview, announcement, bind, restoreFocus } = useDragReschedule({ columns: columns.map((c) => ({ id: c.key, name: c.title })), windowStartMin: startMin, windowEndMin: endMin, step, canCross, onMove, bodies })
  // A cada renderização: quando o cartão enviado pelo teclado reaparece em outra coluna, o foco volta para ele.
  useEffect(() => {
    restoreFocus()
  })

  const focusMin = nowMin ?? columns.flatMap((c) => c.working.map((w) => w.startMin)).reduce((m, v) => Math.min(m, v), Number.POSITIVE_INFINITY)
  useEffect(() => {
    const el = scroller.current
    const body = el?.querySelector<HTMLElement>('[data-col]')
    if (!el || !body) return
    const pxPerMin = body.offsetHeight / (endMin - startMin)
    el.scrollTop = Number.isFinite(focusMin) ? Math.max(0, (focusMin - startMin - 30) * pxPerMin) : 0
    el.scrollLeft = 0
    // Só quando a tela troca de dia ou de visão: o agora que avança a cada minuto não puxa a rolagem de quem está olhando.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollKey])

  const minuteOf = (e: ReactPointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>, el: HTMLElement): number => {
    const r = el.getBoundingClientRect()
    return minuteAtOffset(e.clientY - r.top, r.height, startMin, endMin)
  }

  const pointer = {
    down: (e: ReactPointerEvent<HTMLElement>, c: GridColumn) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('[data-event]')) return
      press.current = { colKey: c.key, startY: e.clientY, startMin: minuteOf(e, e.currentTarget), moved: false, mouse: e.pointerType === 'mouse' }
      if (canSelect && e.pointerType === 'mouse') e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    move: (e: ReactPointerEvent<HTMLElement>, c: GridColumn) => {
      const p = press.current
      if (!p || !p.mouse || !canSelect || p.colKey !== c.key) return
      if (!p.moved && Math.abs(e.clientY - p.startY) < LIMIAR) return
      p.moved = true
      setSelection({ colKey: c.key, a: p.startMin, b: minuteOf(e, e.currentTarget) })
    },
    up: (e: ReactPointerEvent<HTMLElement>, c: GridColumn) => {
      const p = press.current
      press.current = null
      if (!p || !p.moved || p.colKey !== c.key) return
      suppressClick.current = true
      const r = selectionRange(p.startMin, minuteOf(e, e.currentTarget), step, startMin, endMin)
      setSelection(null)
      onSelectRange({ column: c, ...r })
    },
    cancel: () => {
      press.current = null
      setSelection(null)
    },
  }

  const onClickBody = (e: React.MouseEvent<HTMLElement>, c: GridColumn) => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if ((e.target as HTMLElement).closest('[data-event]')) return
    onEmptyClick({ column: c, minute: snapClick(minuteOf(e, e.currentTarget), step, startMin, endMin), x: e.clientX, y: e.clientY })
  }

  const vars: CSSProperties & Record<`--${string}`, string> = { '--af-cols': String(Math.max(1, columns.length)), '--af-win': String(endMin - startMin) }
  const showNow = (c: GridColumn) => c.isToday && nowMin !== null && nowMin >= startMin && nowMin <= endMin
  const selected = selection ? selectionRange(selection.a, selection.b, step, startMin, endMin) : null

  return (
    <div className={cx('af-grid', `af-grid--${view}`, columns.length === 1 && 'af-grid--single')} role="region" aria-label={label} style={vars}>
      <p role="status" className="af-sr">
        {announcement}
      </p>
      <div ref={scroller} className="af-grid__scroll">
        <div className="af-grid__inner">
          <div className="af-grid__corner" aria-hidden="true" />
          {columns.map((c) =>
            view === 'semana' ? (
              <button key={c.key} type="button" className={cx('af-grid__head af-grid__head--day', c.isToday && 'af-grid__head--today')} onClick={() => onHeaderClick(c)} aria-label={`Abrir ${c.title} ${c.subtitle}`}>
                <span className="af-grid__weekday">{c.title}</span>
                <span className="af-grid__daynum">{c.subtitle}</span>
                {c.closed ? <span className="af-grid__note">Sem expediente</span> : null}
              </button>
            ) : (
              <div key={c.key} className={cx('af-grid__head af-grid__head--prof', c.inactive && 'af-grid__head--inactive')}>
                <span className="af-grid__dot" style={{ background: `var(--af-pc-${c.colorIndex % 8})` }} aria-hidden="true" />
                <Avatar name={c.title} src={c.avatarUrl} size="sm" />
                <span className="af-grid__who">
                  <span className="af-grid__name">{c.title}</span>
                  {c.inactive ? <span className="af-grid__note">Fora da agenda</span> : c.closed ? <span className="af-grid__note">Sem expediente</span> : null}
                </span>
                {onBlockDay ? (
                  <button type="button" className="af-grid__blockday" onClick={() => onBlockDay(c)} aria-label={`Bloquear o dia de ${c.title}`} title="Bloquear o dia">
                    <Ban size={16} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            ),
          )}

          <div className="af-grid__rail" aria-hidden="true">
            {hours.map((h, i) => (
              <span key={h.min} className="af-grid__hour" style={{ '--m': String(h.min - startMin) } as CSSProperties} data-first={i === 0 ? '' : undefined}>
                {h.label}
              </span>
            ))}
          </div>

          {columns.map((c) => (
            <div
              key={c.key}
              data-col={c.key}
              className={cx('af-grid__body', c.isToday && 'af-grid__body--today')}
              ref={(el) => {
                if (el) bodies.current.set(c.key, el)
                else bodies.current.delete(c.key)
              }}
              onPointerDown={(e) => pointer.down(e, c)}
              onPointerMove={(e) => pointer.move(e, c)}
              onPointerUp={(e) => pointer.up(e, c)}
              onPointerCancel={pointer.cancel}
              onClick={(e) => onClickBody(e, c)}
            >
              {(c.closed ? [{ startMin, endMin }] : offHours(c.working, startMin, endMin)).map((r) => (
                <div key={r.startMin} aria-hidden="true" className="af-grid__off" style={{ '--m': String(r.startMin - startMin), '--len': String(r.endMin - r.startMin) } as CSSProperties} />
              ))}
              {c.blocks.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  data-event="block"
                  className="af-block"
                  style={{ '--m': String(b.topMin), '--len': String(b.heightMin) } as CSSProperties}
                  aria-label={`Bloqueio, ${b.startLabel} às ${b.endLabel}${b.label === 'Bloqueado' ? '' : `: ${b.label}`}`}
                  onClick={() => onOpenBlock(b.id, c)}
                >
                  <span className="af-block__label">
                    <Ban size={12} aria-hidden="true" />
                    {b.label}
                  </span>
                  <span className="af-block__time">
                    {b.startLabel} – {b.endLabel}
                  </span>
                </button>
              ))}
              {[...c.slips]
                .sort((a, b) => Number(a.status !== 'CANCELED') - Number(b.status !== 'CANCELED') || a.box.topMin - b.box.topMin || a.box.lane - b.box.lane || a.id.localeCompare(b.id))
                .map((s) => (
                  <AppointmentSlip key={s.id} slip={s} onOpen={onOpenSlip} drag={bind(s, c.key)} byProfessional={byProfessional} />
                ))}
              {preview && preview.columnId === c.key ? <DropPreview preview={preview} windowStartMin={startMin} name={(() => { const f = columns.flatMap((x) => x.slips).find((x) => x.id === preview.slipId); return f ? (f.petName ?? f.customerName) : '' })()} /> : null}
              {marker && marker.colKey === c.key ? <div aria-hidden="true" className="af-grid__marker" style={{ ...boxVars({ id: 'm', topMin: marker.startMin - startMin, heightMin: step, lane: 0, lanes: 1 }) }} /> : null}
              {selection && selected && selection.colKey === c.key ? (
                <div aria-hidden="true" className="af-grid__selection" style={boxVars({ id: 's', topMin: selected.startMin - startMin, heightMin: selected.endMin - selected.startMin, lane: 0, lanes: 1 })}>
                  <span>
                    {labelOfMinute(selected.startMin)} – {labelOfMinute(selected.endMin)}
                  </span>
                </div>
              ) : null}
              {showNow(c) && nowMin !== null ? <span className="af-grid__now" aria-hidden="true" style={{ '--m': String(nowMin - startMin) } as CSSProperties} /> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
