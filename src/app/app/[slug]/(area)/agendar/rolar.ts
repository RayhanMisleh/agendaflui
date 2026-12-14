/** Rola até o elemento: suave só com `prefers-reduced-motion: no-preference`. */
export function rolarAte(el: Element | null, block: ScrollLogicalPosition = 'start'): void {
  if (!el || typeof el.scrollIntoView !== 'function') return
  const movimento = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: no-preference)').matches
  el.scrollIntoView({ behavior: movimento ? 'smooth' : 'auto', block })
}
