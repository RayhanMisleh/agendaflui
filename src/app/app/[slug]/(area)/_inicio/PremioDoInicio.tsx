'use client'
import { useState, type CSSProperties } from 'react'
import { Gift } from 'lucide-react'
import type { HomePrize } from '@/server/domain/scheduling/customer-home'
import { pointsText } from '@/shared/terms'
import { Button, Dialog, useToast } from '@/ui/components'
import { ClienteForm } from '../../_lib/ClienteForm'
import { resgatarPremio } from '../premios/actions'

/** Estoque de 1 a 3: o selo "Últimas unidades". Sem limite ou com mais, nada. */
export function ultimasUnidades(stock: number | null): boolean {
  return stock !== null && stock >= 1 && stock <= 3
}

/**
 * Um prêmio no carrossel do Início: imagem (ou o presente), nome, custo e a barra do saldo até o custo. Falta ponto: "Faltam
 * X pontos". Dá para resgatar: "Resgatar" abre a mesma confirmação da tela Prêmios, com a mesma ação (`resgatarPremio`), o
 * custo esperado e a chave de idempotência nascida ao abrir (o toque duplo resgata uma vez só).
 */
export function PremioDoInicio({ slug, prize, balance }: { slug: string; prize: HomePrize; balance: number }) {
  const toast = useToast()
  const [aberto, setAberto] = useState(false)
  const [chave, setChave] = useState('')
  const falta = prize.costPoints - balance
  const parte = Math.min(1, Math.max(0, balance / prize.costPoints))
  return (
    <article className="af-cl-hprize">
      <div className="af-cl-hprize__media">
        {prize.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a imagem vem do armazenamento da conta
          <img src={prize.imageUrl} alt="" draggable={false} />
        ) : (
          <Gift size={40} aria-hidden="true" />
        )}
        {ultimasUnidades(prize.stock) ? <span className="af-cl-hprize__stock">Últimas unidades</span> : null}
      </div>
      <div className="af-cl-hprize__body">
        <h3 className="af-cl-hprize__name">{prize.name}</h3>
        <p className="af-cl-hprize__cost af-tabular">{pointsText(prize.costPoints)}</p>
        <span
          role="progressbar"
          aria-label={`Seus pontos para ${prize.name}`}
          aria-valuemin={0}
          aria-valuemax={prize.costPoints}
          aria-valuenow={Math.min(balance, prize.costPoints)}
          aria-valuetext={falta > 0 ? `${pointsText(balance)} de ${pointsText(prize.costPoints)}` : 'Pontos suficientes'}
          className="af-cl-hprize__bar"
        >
          <span className="af-cl-hprize__fill" style={{ '--parte': parte } as CSSProperties} />
        </span>
        {falta > 0 ? (
          <p className="af-cl-hprize__left">Faltam {pointsText(falta)}</p>
        ) : (
          <Button
            variant="primary"
            size="md"
            className="af-cl-hprize__go"
            onClick={() => {
              setChave(crypto.randomUUID())
              setAberto(true)
            }}
          >
            Resgatar
          </Button>
        )}
      </div>
      <Dialog open={aberto} onClose={() => setAberto(false)} title="Resgatar prêmio">
        <ClienteForm
          action={resgatarPremio}
          slug={slug}
          hidden={{ prizeId: prize.id, expectedCostPoints: String(prize.costPoints), key: chave }}
          submit="Resgatar"
          size="md"
          secondary={
            <Button variant="ghost" onClick={() => setAberto(false)}>
              Cancelar
            </Button>
          }
          onDone={(estado) => {
            setAberto(false)
            toast({ tone: 'success', message: estado.message ?? 'Resgate pedido. Retire no balcão.' })
          }}
        >
          {() => (
            <p className="af-cl-form__text">
              Resgatar {prize.name} por {pointsText(prize.costPoints)}? Seu saldo fica em {pointsText(Math.max(0, balance - prize.costPoints))}.
            </p>
          )}
        </ClienteForm>
      </Dialog>
    </article>
  )
}
