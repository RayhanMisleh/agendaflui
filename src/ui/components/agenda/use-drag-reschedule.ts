'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react'
import type { PageSlip } from '@/server/domain/scheduling/agenda-page'
import { dropTarget, labelOfMinute } from './drag-math'

/** Para onde a ficha vai: a coluna (um profissional no dia, um dia na semana) e o minuto. */
export type MoveTarget = { columnId: string; startMin: number }

export type DragColumn = { id: string; name: string }

export type MovePreview = { slipId: string; columnId: string; startMin: number; heightMin: number; label: string }

/** Quantos pixels o ponteiro precisa andar para um clique virar arrasto. */
const LIMIAR = 4
/** Falado pela região viva quando o movimento acaba sem enviar nada (Esc ou perda de foco). */
const CANCELADO = 'Movimento cancelado.'
const ENVIADO = 'Enviado para confirmar.'
/** Quanto tempo (ms) a ficha que acabou de ser enviada espera para recuperar o foco depois de trocar de coluna. */
const FOCO_ESPERA_MS = 8000

type Args = {
  columns: DragColumn[]
  windowStartMin: number
  windowEndMin: number
  step: number
  /** `true` quando soltar em outra coluna vale (outro profissional no dia, outro dia na semana); senão só dentro da própria. */
  canCross: boolean
  onMove: ((slipId: string, target: MoveTarget) => void) | undefined
  /** O corpo de cada coluna (a área das fichas), por profissional. */
  bodies: RefObject<Map<string, HTMLElement>>
}

type Session = { slip: PageSlip; columnId: string; startX: number; startY: number; grab: number; started: boolean; cancelled: boolean; target: MoveTarget | null }

/**
 * Remarcar arrastando. Mouse e caneta: arrastar a ficha mostra a prévia encaixada na grade e, ao soltar, entrega o alvo a
 * `onMove` (quem chama confirma e grava). Teclado: as setas movem a ficha em foco um passo da grade (para cima e para
 * baixo) ou um profissional (para os lados), Enter entrega e Esc cancela. No toque não há arrastar: só a folha da ficha.
 * Nunca grava nada: quem decide conflito é o servidor.
 */
export function useDragReschedule(args: Args) {
  const latest = useRef(args)
  useEffect(() => {
    latest.current = args
  })
  const session = useRef<Session | null>(null)
  const suppress = useRef(false)
  const stop = useRef<(() => void) | null>(null)
  const [preview, setPreview] = useState<MovePreview | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const enabled = args.onMove !== undefined

  const alvoDe = useCallback((s: Session, x: number, y: number): MoveTarget | null => {
    const a = latest.current
    const permitidas = a.canCross ? a.columns : a.columns.filter((c) => c.id === s.columnId)
    const rects = permitidas.map((c) => a.bodies.current.get(c.id)?.getBoundingClientRect() ?? { left: 0, right: 0, top: 0, bottom: 0 })
    // Os pixels por minuto saem da própria coluna (a altura da hora é do CSS e muda entre computador e celular).
    const altura = (rects[0]?.bottom ?? 0) - (rects[0]?.top ?? 0)
    const alvo = dropTarget({ x, y: y - s.grab }, rects, a.windowStartMin, altura / (a.windowEndMin - a.windowStartMin), a.step)
    const coluna = alvo ? permitidas[alvo.professionalIndex] : undefined
    if (!alvo || !coluna) return null
    return { columnId: coluna.id, startMin: Math.min(alvo.startMin, a.windowEndMin - s.slip.box.heightMin) }
  }, [])

  const limpar = useCallback(() => {
    stop.current?.()
    stop.current = null
    session.current = null
    setPreview(null)
  }, [])

  useEffect(() => limpar, [limpar])

  const origem = (slip: PageSlip, columnId: string): MoveTarget => ({ columnId, startMin: latest.current.windowStartMin + slip.box.topMin })
  const igual = (a: MoveTarget, b: MoveTarget) => a.columnId === b.columnId && a.startMin === b.startMin

  const aoPressionar = useCallback(
    (slip: PageSlip, columnId: string, e: ReactPointerEvent<HTMLElement>) => {
      if (!latest.current.onMove || !slip.draggable || e.pointerType === 'touch' || e.button !== 0) return
      limpar()
      const rect = e.currentTarget.getBoundingClientRect()
      const s: Session = { slip, columnId, startX: e.clientX, startY: e.clientY, grab: e.clientY - rect.top, started: false, cancelled: false, target: null }
      session.current = s

      const mover = (ev: PointerEvent) => {
        if (s.cancelled) return
        if (!s.started && Math.hypot(ev.clientX - s.startX, ev.clientY - s.startY) < LIMIAR) return
        s.started = true
        s.target = alvoDe(s, ev.clientX, ev.clientY)
        setPreview(s.target ? { slipId: slip.id, ...s.target, heightMin: slip.box.heightMin, label: labelOfMinute(s.target.startMin) } : null)
      }
      const soltar = (ev: PointerEvent) => {
        const alvo = s.started && !s.cancelled ? alvoDe(s, ev.clientX, ev.clientY) : null
        const arrastou = s.started
        limpar()
        if (arrastou) {
          suppress.current = true
          setTimeout(() => {
            suppress.current = false
          }, 0)
        }
        if (alvo && !igual(alvo, origem(slip, columnId))) latest.current.onMove?.(slip.id, alvo)
      }
      const teclar = (ev: KeyboardEvent | globalThis.KeyboardEvent) => {
        if (ev.key !== 'Escape') return
        s.cancelled = true
        setPreview(null)
        setAnnouncement(CANCELADO)
      }
      window.addEventListener('pointermove', mover)
      window.addEventListener('pointerup', soltar)
      window.addEventListener('pointercancel', soltar)
      window.addEventListener('keydown', teclar)
      stop.current = () => {
        window.removeEventListener('pointermove', mover)
        window.removeEventListener('pointerup', soltar)
        window.removeEventListener('pointercancel', soltar)
        window.removeEventListener('keydown', teclar)
      }
    },
    [alvoDe, limpar],
  )

  const teclado = useRef<MovePreview | null>(null)
  const fixarTeclado = (p: MovePreview | null, nome?: string, fala = '') => {
    teclado.current = p
    setPreview(p)
    setAnnouncement(p ? `Mover para ${p.label}${nome ? ` com ${nome}` : ''}. Enter confirma, Esc cancela.` : fala)
  }

  // A ficha enviada pelo teclado pode trocar de coluna: o React a remonta e o foco cairia no corpo da página. Guardamos
  // qual era para devolver o foco quando ela reaparecer (e só se ninguém mais o tiver pegado nem houver diálogo aberto).
  const foco = useRef<{ id: string; ate: number } | null>(null)
  const restoreFocus = useCallback(() => {
    const f = foco.current
    if (!f) return
    if (performance.now() > f.ate) {
      foco.current = null
      return
    }
    if (document.querySelector('dialog[open]')) return
    const ativo = document.activeElement
    const alvo = Array.from(document.querySelectorAll<HTMLElement>('[data-slip]')).find((el) => el.dataset.slip === f.id)
    if (ativo && ativo !== document.body && ativo !== alvo) {
      foco.current = null
      return
    }
    if (ativo === document.body || ativo === null) {
      if (alvo) {
        alvo.focus()
        foco.current = null
      }
    }
  }, [])

  const aoTeclar = useCallback((slip: PageSlip, columnId: string, e: KeyboardEvent<HTMLElement>) => {
    const a = latest.current
    if (!a.onMove || !slip.draggable) return
    const atual = teclado.current?.slipId === slip.id ? teclado.current : null
    if (e.key === 'Escape' && atual) {
      e.preventDefault()
      e.stopPropagation()
      fixarTeclado(null, undefined, CANCELADO)
      return
    }
    if (e.key === 'Enter' && atual) {
      e.preventDefault()
      const alvo = { columnId: atual.columnId, startMin: atual.startMin }
      const mudou = !igual(alvo, origem(slip, columnId))
      fixarTeclado(null, undefined, mudou ? ENVIADO : CANCELADO)
      if (mudou) {
        foco.current = { id: slip.id, ate: performance.now() + FOCO_ESPERA_MS }
        a.onMove(slip.id, alvo)
      }
      return
    }
    const base = atual ?? { slipId: slip.id, ...origem(slip, columnId), heightMin: slip.box.heightMin, label: '' }
    let { columnId: coluna, startMin } = base
    if (e.key === 'ArrowDown') startMin += a.step
    else if (e.key === 'ArrowUp') startMin -= a.step
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      if (!a.canCross) return
      const i = a.columns.findIndex((c) => c.id === coluna)
      const vizinha = a.columns[i + (e.key === 'ArrowRight' ? 1 : -1)]
      if (vizinha) coluna = vizinha.id
    } else return
    e.preventDefault()
    startMin = Math.min(a.windowEndMin - slip.box.heightMin, Math.max(a.windowStartMin, startMin))
    fixarTeclado(
      { slipId: slip.id, columnId: coluna, startMin, heightMin: slip.box.heightMin, label: labelOfMinute(startMin) },
      a.columns.find((c) => c.id === coluna)?.name,
    )
  }, [])

  const bind = (slip: PageSlip, columnId: string) => ({
    draggable: enabled && slip.draggable,
    lifted: preview?.slipId === slip.id,
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => aoPressionar(slip, columnId, e),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => aoTeclar(slip, columnId, e),
    onBlur: () => {
      if (teclado.current?.slipId === slip.id) fixarTeclado(null, undefined, CANCELADO)
    },
    /** Depois de um arrasto o clique que o navegador solta junto não abre a ficha. */
    consumeClick: () => suppress.current,
  })

  return { preview, announcement, bind, restoreFocus }
}
