'use client'
import { useState } from 'react'
import { Button, Dialog, useToast } from '@/ui/components'
import { pointsText } from '@/shared/terms'
import { ClienteForm } from '../../../_lib/ClienteForm'
import { resgatarPremio } from '../actions'

/**
 * "Resgatar" e a confirmação ("Seu saldo fica em …"), iguais na tela Prêmios e no Início. A chave de idempotência nasce ao
 * abrir a confirmação: o toque duplo resgata uma vez só.
 */
export function BotaoResgatar({
  slug,
  prize,
  balance,
  className,
}: {
  slug: string
  prize: { id: string; name: string; costPoints: number }
  balance: number
  className?: string
}) {
  const toast = useToast()
  const [aberto, setAberto] = useState(false)
  const [chave, setChave] = useState('')
  return (
    <>
      <Button
        variant="primary"
        className={className}
        onClick={() => {
          setChave(crypto.randomUUID())
          setAberto(true)
        }}
      >
        Resgatar
      </Button>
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
    </>
  )
}
