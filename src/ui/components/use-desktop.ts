'use client'
import { useSyncExternalStore } from 'react'

const CONSULTA = '(min-width: 48rem)'

function assinar(aviso: () => void): () => void {
  const m = window.matchMedia(CONSULTA)
  m.addEventListener('change', aviso)
  return () => m.removeEventListener('change', aviso)
}

/** `true` a partir de 48rem (o mesmo corte do CSS). No servidor vale `true`: o celular acerta logo depois da hidratação. */
export function useDesktop(): boolean {
  return useSyncExternalStore(assinar, () => window.matchMedia(CONSULTA).matches, () => true)
}
