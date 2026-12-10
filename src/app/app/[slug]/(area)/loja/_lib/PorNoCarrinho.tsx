'use client'
import { useActionState, useEffect, useState } from 'react'
import Link from 'next/link'
import { ShoppingCart } from 'lucide-react'
import { Button, FormErrors, SubmitButton } from '@/ui/components'
import { ESTADO_VAZIO, type EstadoCliente } from '../../../_lib/estado'
import { porNoCarrinho } from '../actions'
import { Quantidade } from './Quantidade'

/**
 * A compra do produto: quantidade e "Pôr no carrinho" na mesma linha (no celular, fixa acima da navegação). Ao pôr, uma linha
 * curta ("No carrinho. Ver carrinho") toma o lugar da nota e some sozinha, para a barra fixa não mudar de altura. Esgotado: botão desabilitado. `max` é o que dá para ter do produto (estoque e teto por linha) e
 * `noCarrinho`, o que a pessoa já pôs: o seletor só vai até o que ainda cabe (o servidor confere de novo a soma).
 */
export function PorNoCarrinho({ slug, productId, max, noCarrinho = 0 }: { slug: string; productId: string; max: number; noCarrinho?: number }) {
  const [estado, action] = useActionState(porNoCarrinho.bind(null, slug), ESTADO_VAZIO)
  const [quantidade, setQuantidade] = useState(1)
  // O aviso de "pôs" some sozinho: guarda o estado cujo aviso já passou.
  const [passou, setPassou] = useState<EstadoCliente | null>(null)
  useEffect(() => {
    if (!estado.ok) return
    const t = setTimeout(() => setPassou(estado), 4000)
    return () => clearTimeout(t)
  }, [estado])
  const cabe = max - noCarrinho
  if (max < 1) {
    return (
      <div className="af-cl-buy">
        <Button variant="secondary" size="lg" disabled>
          Esgotado
        </Button>
      </div>
    )
  }
  const aviso =
    estado.ok && estado.message && passou !== estado ? (
      <p role="status" className="af-cl-added af-cl-buy__line">
        No carrinho.{' '}
        <Link href={`/${slug}/loja/carrinho`} className="af-cl-link">
          Ver carrinho
        </Link>
      </p>
    ) : noCarrinho > 0 ? (
      <p className="af-cl-buy__note af-cl-buy__line">{cabe < 1 ? `Você já tem ${noCarrinho} no carrinho: é tudo o que dá para comprar agora.` : `Você já tem ${noCarrinho} no carrinho.`}</p>
    ) : null
  if (cabe < 1) {
    return (
      <div className="af-cl-buy">
        {aviso}
        <Link href={`/${slug}/loja/carrinho`} className="af-button af-button--primary af-button--lg">
          <span className="af-button__label">Ver carrinho</span>
        </Link>
      </div>
    )
  }
  // Depois de pôr, a página relê o carrinho e o que cabe diminui: a escolha nunca passa do que cabe.
  const valor = Math.min(quantidade, cabe)
  return (
    <div className="af-cl-buy">
      {aviso}
      {estado.ok ? null : <FormErrors message={estado.message} fields={estado.fields} />}
      <form action={action} className="af-cl-buy__row" noValidate>
        <input type="hidden" name="productId" value={productId} />
        <input type="hidden" name="quantity" value={String(valor)} />
        <Quantidade value={valor} max={cabe} onChange={setQuantidade} />
        <SubmitButton variant="primary" size="lg" icon={<ShoppingCart size={18} />}>
          Pôr no carrinho
        </SubmitButton>
      </form>
    </div>
  )
}
