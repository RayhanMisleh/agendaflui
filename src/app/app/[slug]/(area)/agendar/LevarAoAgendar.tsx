'use client'
import { useEffect } from 'react'

/** Rola até o elemento: suave só com `prefers-reduced-motion: no-preference`. */
export function rolarAte(el: Element | null, block: ScrollLogicalPosition = 'start'): void {
  if (!el || typeof el.scrollIntoView !== 'function') return
  const movimento = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: no-preference)').matches
  el.scrollIntoView({ behavior: movimento ? 'smooth' : 'auto', block })
}

/**
 * Rola até o Agendar do Início quando o endereço traz a âncora dele (`#agendar` ou `#servicos`) ou com `sempre` (pré-seleção). A carga
 * direta por endereço para no esqueleto, então quem rola é o que monta depois.
 */
export function rolarAteAgendar(sempre: boolean): void {
  if (!sempre && !['#agendar', '#servicos'].includes(window.location.hash)) return
  rolarAte(document.getElementById('agendar'))
}

/** Para quando a cascata não está na tela (cliente sem pet): a âncora leva ao convite no lugar dela. */
export function LevarAoAgendar() {
  useEffect(() => rolarAteAgendar(false), [])
  return null
}
