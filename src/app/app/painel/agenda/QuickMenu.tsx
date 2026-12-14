'use client'
import { useEffect } from 'react'
import { CalendarPlus, CalendarX2 } from 'lucide-react'
import { Sheet, popoverPosition } from '@/ui/components'
import { formatShortDayMonth } from '@/ui/format'

/** O horário vazio em que a pessoa tocou: o dia, o minuto (no passo da conta) e quem atende, se a coluna diz. */
export type Rapido = { x: number; y: number; date: string; startMin: number; time: string; professionalId: string | null; professionalName: string | null; past: boolean }

const LARGURA = 264
const ALTURA = 116

function Itens({ q, podeBloquear, onNovo, onBloquear }: { q: Rapido; podeBloquear: boolean; onNovo: () => void; onBloquear: () => void }) {
  return (
    <>
      <button type="button" role="menuitem" className="af-qmenu__item" autoFocus onClick={onNovo}>
        <CalendarPlus size={20} aria-hidden="true" />
        <span>Novo horário às {q.time}</span>
      </button>
      {podeBloquear && !q.past ? (
        <button type="button" role="menuitem" className="af-qmenu__item" onClick={onBloquear}>
          <CalendarX2 size={20} aria-hidden="true" />
          <span>Bloquear horário</span>
        </button>
      ) : null}
    </>
  )
}

/**
 * Menu rápido da área vazia da grade: popover junto ao clique no computador, folha de baixo no celular. No passado só há o
 * novo horário (bloquear o que já passou não faz sentido).
 */
export function QuickMenu({ quick, desktop, podeBloquear, onClose, onNovo, onBloquear }: { quick: Rapido | null; desktop: boolean; podeBloquear: boolean; onClose: () => void; onNovo: (q: Rapido) => void; onBloquear: (q: Rapido) => void }) {
  useEffect(() => {
    if (!quick || !desktop) return
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [quick, desktop, onClose])

  if (!desktop) {
    return (
      <Sheet open={quick !== null} onClose={onClose} title={quick ? `${formatShortDayMonth(quick.date)}, ${quick.time}${quick.professionalName ? ` · ${quick.professionalName}` : ''}` : 'Horário'}>
        {quick ? (
          <div role="menu" aria-label="Ações do horário" className="af-qmenu af-qmenu--sheet">
            <Itens q={quick} podeBloquear={podeBloquear} onNovo={() => onNovo(quick)} onBloquear={() => onBloquear(quick)} />
          </div>
        ) : null}
      </Sheet>
    )
  }
  if (!quick) return null
  const pos = popoverPosition({ x: quick.x, y: quick.y, width: LARGURA, height: ALTURA, vw: window.innerWidth, vh: window.innerHeight })
  return (
    <div className="af-qmenu__scrim" onClick={onClose}>
      <div role="menu" aria-label="Ações do horário" className="af-qmenu" style={{ left: pos.left, top: pos.top, width: LARGURA, transformOrigin: pos.origin }} onClick={(e) => e.stopPropagation()}>
        <Itens q={quick} podeBloquear={podeBloquear} onNovo={() => onNovo(quick)} onBloquear={() => onBloquear(quick)} />
      </div>
    </div>
  )
}
