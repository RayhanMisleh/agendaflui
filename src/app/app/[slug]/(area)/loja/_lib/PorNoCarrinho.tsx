'use client'
import { useState } from 'react'
import Link from 'next/link'
import { ShoppingCart } from 'lucide-react'
import { Button } from '@/ui/components'
import { ClienteForm } from '../../../_lib/ClienteForm'
import { porNoCarrinho } from '../actions'
import { Quantidade } from './Quantidade'

/**
 * Escolhe a quantidade e põe no carrinho; ao pôr, diz o que fez e leva ao carrinho. Esgotado: botão desabilitado. `max` é o
 * que dá para ter do produto (estoque e teto por linha) e `noCarrinho`, o que a pessoa já pôs: o seletor só vai até o que
 * ainda cabe (o servidor confere de novo a soma).
 */
export function PorNoCarrinho({ slug, productId, max, noCarrinho = 0 }: { slug: string; productId: string; max: number; noCarrinho?: number }) {
  const [quantidade, setQuantidade] = useState(1)
  const cabe = max - noCarrinho
  if (max < 1) {
    return (
      <Button variant="secondary" size="lg" disabled>
        Esgotado
      </Button>
    )
  }
  if (cabe < 1) {
    return (
      <p role="status" className="af-cl-added">
        Você já tem {noCarrinho} no carrinho: é tudo o que dá para comprar agora.{' '}
        <Link href={`/${slug}/loja/carrinho`} className="af-cl-link">
          Ver carrinho
        </Link>
      </p>
    )
  }
  // Depois de pôr, a página relê o carrinho e o que cabe diminui: a escolha nunca passa do que cabe.
  const valor = Math.min(quantidade, cabe)
  return (
    <ClienteForm action={porNoCarrinho} slug={slug} hidden={{ productId, quantity: String(valor) }} submit="Pôr no carrinho" submitIcon={<ShoppingCart size={18} />}>
      {(estado) => (
        <>
          {noCarrinho > 0 ? <p className="af-cl-muted">Você já tem {noCarrinho} no carrinho.</p> : null}
          <Quantidade value={valor} max={cabe} onChange={setQuantidade} />
          {estado.ok && estado.message ? (
            <p role="status" className="af-cl-added">
              {estado.message}{' '}
              <Link href={`/${slug}/loja/carrinho`} className="af-cl-link">
                Ver carrinho
              </Link>
            </p>
          ) : null}
        </>
      )}
    </ClienteForm>
  )
}
