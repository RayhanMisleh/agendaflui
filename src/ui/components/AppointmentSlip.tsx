import type { CSSProperties, KeyboardEventHandler, PointerEventHandler } from 'react'
import type { PageSlip } from '@/server/domain/scheduling/agenda-page'
import { SITUACOES } from './AppointmentStatusBadge'
import { boxVars, slipColor } from './agenda/grid-math'
import { cx } from './cx'

/**
 * O cartão de um atendimento na grade: fundo claro na cor (a situação quando só um profissional aparece, o profissional
 * quando vários dividem a grade) e faixa de 4 px à esquerda. O que cabe depende da ALTURA (consulta de contêiner no CSS):
 * compacto mostra hora e pet, o normal pet e serviço, o espaçoso acrescenta o horário completo e o cliente. O nome acessível
 * diz hora, pet ou cliente, serviços e situação, nunca só cor. Quem posiciona é o CSS, pelas variáveis de `boxVars`.
 */
export type SlipDrag = {
  draggable: boolean
  lifted: boolean
  onPointerDown: PointerEventHandler<HTMLElement>
  onKeyDown: KeyboardEventHandler<HTMLElement>
  onBlur: () => void
  consumeClick: () => boolean
}

export function AppointmentSlip({ slip, onOpen, drag, byProfessional = false }: { slip: PageSlip; onOpen: (id: string) => void; drag?: SlipDrag; byProfessional?: boolean }) {
  const situacao = SITUACOES[slip.status].texto
  const principal = slip.petName ?? slip.customerName
  const style: CSSProperties & Record<`--${string}`, string> = { ...boxVars(slip.box), '--ec': slipColor(slip.status, slip.colorIndex, byProfessional) }
  return (
    <button
      type="button"
      data-event="slip"
      data-slip={slip.id}
      data-status={slip.status}
      aria-label={`${slip.startLabel}, ${principal}, ${slip.services}, ${situacao}${slip.squeezeIn ? ', encaixe' : ''}`}
      className={cx('af-ev', `af-ev--${slip.status.toLowerCase().replace('_', '-')}`, slip.attention && 'af-ev--attention', slip.squeezeIn && 'af-ev--squeeze', drag?.draggable && 'af-ev--movable', drag?.lifted && 'af-ev--lifted')}
      style={style}
      onClick={() => {
        if (drag?.consumeClick()) return
        onOpen(slip.id)
      }}
      {...(drag?.draggable ? { onPointerDown: drag.onPointerDown, onKeyDown: drag.onKeyDown, onBlur: drag.onBlur } : {})}
    >
      <span className="af-ev__box">
        <span className="af-ev__time">{slip.startLabel}</span>
        <span className="af-ev__name">{principal}</span>
        <span className="af-ev__service">{slip.services}</span>
        <span className="af-ev__when">
          {slip.startLabel} – {slip.endLabel}
          {slip.petName ? ` · ${slip.customerName}` : ''}
        </span>
        {slip.status === 'CONFIRMED' ? null : <span className="af-ev__status">{situacao}</span>}
        {slip.squeezeIn ? <span className="af-ev__tag">Encaixe</span> : null}
      </span>
    </button>
  )
}
