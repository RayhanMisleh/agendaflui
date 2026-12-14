import type { CSSProperties } from 'react'
import type { MovePreview } from './use-drag-reschedule'

/** A prévia de onde a ficha vai cair, já encaixada na grade. É o que flutua: leva a sombra; só aparece enquanto se move. */
export function DropPreview({ preview, windowStartMin, name }: { preview: MovePreview; windowStartMin: number; name: string }) {
  const style: CSSProperties & Record<`--${string}`, string> = { '--m': String(preview.startMin - windowStartMin), '--len': String(preview.heightMin), '--lane': '0', '--lanes': '1' }
  return (
    <div aria-hidden="true" className="af-ev af-ev--preview" style={style}>
      <span className="af-ev__name">{name}</span>
      <span className="af-ev__time">{preview.label}</span>
    </div>
  )
}
