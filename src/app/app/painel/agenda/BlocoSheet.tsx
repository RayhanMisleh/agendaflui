'use client'
import { Trash2 } from 'lucide-react'
import { Sheet } from '@/ui/components'
import { formatLongDate } from '@/ui/format'
import { AcaoDeLinha } from '../_lib/AcaoDeLinha'
import { removerBloqueio } from '../equipe/actions'

export type BloqueioAberto = { id: string; date: string; startLabel: string; endLabel: string; label: string; professionalName: string | null }

/** Um bloqueio que já existe: quando é, o motivo (só quem pode vê-lo) e remover. */
export function BlocoSheet({ bloqueio, podeRemover, onClose }: { bloqueio: BloqueioAberto | null; podeRemover: boolean; onClose: () => void }) {
  return (
    <Sheet open={bloqueio !== null} onClose={onClose} title="Horário bloqueado">
      {bloqueio ? (
        <div className="af-slipdetail">
          <dl className="af-slipdetail__facts">
            <div>
              <dt>Quando</dt>
              <dd>
                {formatLongDate(bloqueio.date)}, {bloqueio.startLabel} às {bloqueio.endLabel}
              </dd>
            </div>
            {bloqueio.professionalName ? (
              <div>
                <dt>Profissional</dt>
                <dd>{bloqueio.professionalName}</dd>
              </div>
            ) : null}
            <div>
              <dt>Motivo</dt>
              <dd>{bloqueio.label}</dd>
            </div>
          </dl>
          {podeRemover ? (
            <div className="af-slipdetail__actions">
              <AcaoDeLinha action={removerBloqueio} campos={{ id: bloqueio.id }} variant="secondary" size="md" icon={<Trash2 size={18} />} onDone={onClose}>
                Remover bloqueio
              </AcaoDeLinha>
            </div>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  )
}
