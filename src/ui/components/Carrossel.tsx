'use client'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cx } from './cx'

export type CarrosselItem = { key: string; label: string; content: ReactNode }

const MOVIMENTO = '(prefers-reduced-motion: no-preference)'

/** O respiro do começo do trilho (o item encaixa depois dele). */
function recuo(el: HTMLElement): number {
  return parseFloat(getComputedStyle(el).paddingInlineStart) || 0
}

function querMovimento(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(MOVIMENTO).matches
}

/**
 * Carrossel de rolagem lateral com encaixe (`scroll-snap`), sem barra de rolagem e com o próximo item espiando na borda.
 * Acessível: `region` com `aria-roledescription="carrossel"`, cada item um grupo rotulado ("2 de 5: ..."), setas do teclado
 * movem um item, os botões de seta aparecem só no computador e os pontos (`dots`) levam a cada item. `autoplay` (ms) avança
 * sozinho só com `prefers-reduced-motion: no-preference`, para enquanto o mouse está em cima, o foco está dentro ou a aba está
 * oculta, e para de vez quando a pessoa toca, rola ou usa o teclado. A forma (largura dos itens) vem do `variant` no CSS.
 */
export function Carrossel({
  label,
  items,
  variant,
  dots = false,
  autoplay,
  className,
}: {
  label: string
  items: CarrosselItem[]
  variant: 'banner' | 'card' | 'chip'
  dots?: boolean
  autoplay?: number
  className?: string
}) {
  const trilho = useRef<HTMLDivElement>(null)
  const [ativo, setAtivo] = useState(0)
  const [nasPontas, setNasPontas] = useState({ inicio: true, fim: items.length <= 1 })
  const [mexeu, setMexeu] = useState(false)
  const [pausa, setPausa] = useState({ mouse: false, foco: false, oculta: false })
  const total = items.length

  const irPara = useCallback((i: number) => {
    const el = trilho.current
    const alvo = el?.children[i]
    if (!el || !(alvo instanceof HTMLElement)) return
    setAtivo(i)
    // O trilho é `position: relative`: `offsetLeft` do item já é medido a partir dele.
    const left = alvo.offsetLeft - recuo(el)
    if (typeof el.scrollTo === 'function') el.scrollTo({ left, behavior: querMovimento() ? 'smooth' : 'auto' })
    else el.scrollLeft = left
  }, [])

  // O item ativo e as pontas saem da posição de rolagem (o dedo, a roda e o encaixe mexem nela sem passar por aqui).
  const aoRolar = useCallback(() => {
    const el = trilho.current
    if (!el) return
    const filhos = Array.from(el.children).filter((c): c is HTMLElement => c instanceof HTMLElement)
    const pos = el.scrollLeft + recuo(el)
    let melhor = 0
    filhos.forEach((f, i) => {
      if (Math.abs(f.offsetLeft - pos) < Math.abs((filhos[melhor]?.offsetLeft ?? 0) - pos)) melhor = i
    })
    const fim = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4
    // No fim da faixa o último item conta como o ativo (no computador cabem dois e o último nunca chega à borda esquerda).
    setAtivo(fim && el.scrollLeft > 4 ? filhos.length - 1 : melhor)
    setNasPontas({ inicio: el.scrollLeft <= 4, fim })
  }, [])

  // Ao montar e ao mudar o tamanho da tela: tudo cabe? Então as setas ficam desabilitadas (não há para onde ir).
  useEffect(() => {
    aoRolar()
    window.addEventListener('resize', aoRolar)
    return () => window.removeEventListener('resize', aoRolar)
  }, [aoRolar])

  useEffect(() => {
    const ocultar = () => setPausa((p) => ({ ...p, oculta: document.hidden }))
    document.addEventListener('visibilitychange', ocultar)
    return () => document.removeEventListener('visibilitychange', ocultar)
  }, [])

  const parado = mexeu || pausa.mouse || pausa.foco || pausa.oculta
  useEffect(() => {
    if (!autoplay || total < 2 || parado || !querMovimento()) return
    const t = window.setInterval(() => irPara((ativo + 1) % total), autoplay)
    return () => window.clearInterval(t)
  }, [autoplay, total, parado, ativo, irPara])

  function teclado(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    // Um diálogo aberto de dentro de um item (resgatar prêmio) não move o carrossel.
    if (e.target instanceof Element && e.target.closest('dialog')) return
    e.preventDefault()
    setMexeu(true)
    irPara(Math.min(total - 1, Math.max(0, ativo + (e.key === 'ArrowRight' ? 1 : -1))))
  }

  const mexer = () => setMexeu(true)

  return (
    <section
      role="region"
      aria-roledescription="carrossel"
      aria-label={label}
      className={cx('af-cl-carousel', `af-cl-carousel--${variant}`, className)}
      onKeyDown={teclado}
      onPointerEnter={() => setPausa((p) => ({ ...p, mouse: true }))}
      onPointerLeave={() => setPausa((p) => ({ ...p, mouse: false }))}
      onFocus={() => setPausa((p) => ({ ...p, foco: true }))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPausa((p) => ({ ...p, foco: false }))
      }}
    >
      <div ref={trilho} className="af-cl-carousel__track" onScroll={aoRolar} onPointerDown={mexer} onWheel={mexer} onTouchStart={mexer}>
        {items.map((item, i) => (
          <div key={item.key} role="group" aria-roledescription="item" aria-label={`${i + 1} de ${total}: ${item.label}`} className="af-cl-carousel__item">
            {item.content}
          </div>
        ))}
      </div>
      {total > 1 ? (
        <div className="af-cl-carousel__arrows">
          <button
            type="button"
            className="af-cl-carousel__arrow"
            aria-label="Anterior"
            disabled={nasPontas.inicio}
            onClick={() => {
              mexer()
              irPara(Math.max(0, ativo - 1))
            }}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="af-cl-carousel__arrow"
            aria-label="Próximo"
            disabled={nasPontas.fim}
            onClick={() => {
              mexer()
              irPara(Math.min(total - 1, ativo + 1))
            }}
          >
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {dots && total > 1 ? (
        <div className="af-cl-carousel__dots" role="group" aria-label={`Escolher em ${label}`}>
          {items.map((item, i) => (
            <button
              key={item.key}
              type="button"
              className={cx('af-cl-carousel__dot', i === ativo && 'is-active')}
              aria-label={`Ir para ${i + 1} de ${total}: ${item.label}`}
              aria-current={i === ativo ? 'true' : undefined}
              onClick={() => {
                mexer()
                irPara(i)
              }}
            />
          ))}
        </div>
      ) : null}
    </section>
  )
}
