'use client'
import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button, Dialog, Sheet } from '@/ui/components'
import { formatLongDate } from '@/ui/format'
import { PainelForm } from '../_lib/PainelForm'
import type { EstadoPainel } from '../_lib/PainelForm'
import { removerBloqueio } from '../equipe/actions'

export type BloqueioAberto = { id: string; date: string; startLabel: string; endLabel: string; label: string; professionalName: string | null }

/** Um bloqueio que já existe: quando é, o motivo (só quem pode vê-lo) e remover, depois de confirmar. */
export function BlocoSheet({ bloqueio, podeRemover, onClose }: { bloqueio: BloqueioAberto | null; podeRemover: boolean; onClose: () => void }) {
  const [confirmando, setConfirmando] = useState(false)
  const fechar = () => {
    setConfirmando(false)
    onClose()
  }
  const inicial: EstadoPainel = { ok: false, message: null, fields: {}, values: {} }
  return (
    <>
    <Sheet open={bloqueio !== null} onClose={fechar} title="Horário bloqueado">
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
              <Button variant="secondary" icon={<Trash2 size={18} />} onClick={() => setConfirmando(true)}>
                Remover bloqueio
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </Sheet>
    <Dialog open={confirmando && bloqueio !== null} onClose={() => setConfirmando(false)} title="Remover este bloqueio?">
      {bloqueio ? (
        <PainelForm action={removerBloqueio} initial={inicial} submit="Remover bloqueio" onDone={fechar} secondary={<Button variant="ghost" onClick={() => setConfirmando(false)}>Voltar</Button>}>
          {() => (
            <>
              <input type="hidden" name="id" value={bloqueio.id} />
              <p className="af-confirm__text">O horário volta a ficar livre para marcar.</p>
            </>
          )}
        </PainelForm>
      ) : null}
    </Dialog>
    </>
  )
}
