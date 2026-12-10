import Link from 'next/link'
import { ShoppingCart } from 'lucide-react'

/** O carrinho no cabeçalho das telas da Loja: botão redondo só com o ícone e o selo de quantas unidades há. */
export function BotaoDoCarrinho({ slug, unidades }: { slug: string; unidades: number }) {
  return (
    <Link href={`/${slug}/loja/carrinho`} className="af-cl-cart" aria-label={unidades > 0 ? `Carrinho, ${unidades} ${unidades === 1 ? 'unidade' : 'unidades'}` : 'Carrinho'}>
      <ShoppingCart size={20} aria-hidden="true" />
      {unidades > 0 ? (
        <span className="af-cl-cart__badge" aria-hidden="true">
          {unidades > 99 ? '99+' : unidades}
        </span>
      ) : null}
    </Link>
  )
}
