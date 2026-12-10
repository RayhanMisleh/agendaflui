'use client'
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { Button } from '@/ui/components'

/**
 * Um bloco da cascata: título e conteúdo. Ao surgir (depois da primeira tela) a página rola até ele, suave só com
 * `prefers-reduced-motion: no-preference`; `rolar={false}` é para o que já estava lá quando a tela abriu.
 */
export function Bloco({
  id,
  title,
  hint,
  rolar = true,
  perto = false,
  children,
}: {
  id: string
  title: string
  hint?: string
  rolar?: boolean
  /** Surge logo abaixo de algo que ainda se usa (os serviços, que se somam): rola só o necessário para o bloco caber à vista. */
  perto?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!rolar || !el || typeof el.scrollIntoView !== 'function') return
    const movimento = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: no-preference)').matches
    el.scrollIntoView({ behavior: movimento ? 'smooth' : 'auto', block: perto ? 'nearest' : 'start' })
  }, [rolar, perto])
  return (
    <section ref={ref} className="af-cl-casc__bloco" aria-labelledby={`casc-${id}`}>
      <h3 id={`casc-${id}`} tabIndex={-1} className="af-cl-casc__title">
        {title}
      </h3>
      {hint ? <p className="af-cl-casc__hint">{hint}</p> : null}
      {children}
    </section>
  )
}

/** O esqueleto de uma fileira de cartões enquanto a consulta carrega. */
export function Carregando({ altura = '9rem' }: { altura?: string }) {
  return (
    <div className="af-cl-casc__loading" role="status" aria-live="polite">
      <span className="af-sr">Carregando…</span>
      {[0, 1, 2].map((i) => (
        <span key={i} aria-hidden="true" className="af-skel af-skel--card" style={{ '--h': altura } as CSSProperties} />
      ))}
    </div>
  )
}

/** Falha de uma consulta: diz o que houve e oferece "Tentar de novo". */
export function ConsultaFalhou({ message, onTentar }: { message: string; onTentar: () => void }) {
  return (
    <div role="alert" className="af-cl-casc__failed">
      <p className="af-cl-casc__error">
        <CircleAlert size={16} aria-hidden="true" />
        <span>{message}</span>
      </p>
      <Button variant="secondary" onClick={onTentar}>
        Tentar de novo
      </Button>
    </div>
  )
}
