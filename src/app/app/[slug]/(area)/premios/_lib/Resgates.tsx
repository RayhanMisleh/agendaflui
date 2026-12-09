'use client'
import { useState } from 'react'
import { Button, ConfirmDialog, useToast } from '@/ui/components'
import { pointsText } from '@/shared/terms'
import type { EstadoCliente } from '../../../_lib/estado'
import { cancelarResgate } from '../actions'

export type ResgatePendente = {
  id: string
  prizeName: string
  costPoints: number
  createdLabel: string
  /** O cliente ainda cancela (pouco depois do pedido; depois pode já ter retirado no balcão, e só a loja cancela). */
  podeCancelar: boolean
  cancelarAte: string | null
}

const VAZIO = { ok: false, message: null, fields: {} }

/**
 * Os resgates que esperam a retirada no balcão. Dentro do prazo, "Cancelar resgate" pede confirmação (os pontos voltam);
 * passado o prazo, só a loja cancela.
 */
export function Resgates({ slug, resgates }: { slug: string; resgates: ResgatePendente[] }) {
  const toast = useToast()
  const [cancelando, setCancelando] = useState<ResgatePendente | null>(null)
  if (resgates.length === 0) return null
  return (
    <section className="af-cl-redemptions" aria-labelledby="resgates-titulo">
      <h2 id="resgates-titulo" className="af-cl-section">
        Seus resgates
      </h2>
      <ul className="af-cl-redemptions__list">
        {resgates.map((r) => (
          <li key={r.id} className="af-cl-redemption">
            <div className="af-cl-redemption__main">
              <p className="af-cl-redemption__name">{r.prizeName}</p>
              <p className="af-cl-redemption__meta">
                {pointsText(r.costPoints)} · pedido em {r.createdLabel}
              </p>
              {r.podeCancelar ? (
                <>
                  <p className="af-cl-redemption__hint">Retire no balcão.</p>
                  {r.cancelarAte ? <p className="af-cl-redemption__hint">Dá para cancelar até {r.cancelarAte}, antes de retirar.</p> : null}
                </>
              ) : (
                <p className="af-cl-redemption__hint">Retire no balcão. Para cancelar, fale com a loja.</p>
              )}
            </div>
            {r.podeCancelar ? (
              <Button variant="ghost" size="sm" onClick={() => setCancelando(r)}>
                Cancelar resgate
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        key={cancelando?.id ?? 'nenhum'}
        open={cancelando !== null}
        onClose={() => setCancelando(null)}
        title={cancelando ? `Cancelar o resgate de ${cancelando.prizeName}?` : 'Cancelar resgate?'}
        description={cancelando ? `Você recebe de volta ${pointsText(cancelando.costPoints)}.` : 'Os pontos voltam para você.'}
        confirmLabel="Cancelar resgate"
        cancelLabel="Manter resgate"
        initialState={VAZIO}
        hidden={{ id: cancelando?.id ?? '' }}
        action={async (prev, fd) => {
          const r = await cancelarResgate(slug, prev as EstadoCliente, fd)
          if (r.ok) {
            setCancelando(null)
            toast({ tone: 'success', message: r.message ?? 'Resgate cancelado.' })
          }
          return r
        }}
      />
    </section>
  )
}
