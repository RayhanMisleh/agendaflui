import Link from 'next/link'
import { ShoppingBag } from 'lucide-react'
import type { PublicProduct } from '@/server/domain/store/products'
import { formatMoney } from '@/ui/format'
import { MaisUm } from './MaisUm'
import { descontoDe } from './preco'

/** Um produto da vitrine, em caixa branca: foto quadrada (selo de desconto, "Esgotado"), nome em até 2 linhas e, na base, o preço e o "+". */
export function ProdutoCartao({ slug, produto }: { slug: string; produto: PublicProduct }) {
  const imagem = produto.images[0]?.url ?? null
  const desconto = descontoDe(produto)
  return (
    <li className="af-cl-product">
      <Link href={`/${slug}/loja/produto/${produto.id}`} className="af-cl-product__link">
        <span className="af-cl-product__media" aria-hidden="true">
          {imagem ? (
            // eslint-disable-next-line @next/next/no-img-element -- a imagem vem do armazenamento da conta
            <img src={imagem} alt="" loading="lazy" />
          ) : (
            <ShoppingBag size={32} />
          )}
          {produto.available ? (desconto ? <span className="af-cl-product__badge">-{desconto}%</span> : null) : <span className="af-cl-product__soldout">Esgotado</span>}
        </span>
        <span className="af-cl-product__name">
          {produto.name}
          {produto.available ? null : <span className="af-sr"> (esgotado)</span>}
        </span>
      </Link>
      <div className="af-cl-product__foot">
        <p className="af-cl-product__price">
          {produto.promoPriceCents !== null ? <s className="af-cl-product__old">{formatMoney(produto.priceCents)}</s> : null}
          <span>{formatMoney(produto.finalPriceCents)}</span>
        </p>
        {produto.available ? <MaisUm slug={slug} productId={produto.id} nome={produto.name} /> : null}
      </div>
    </li>
  )
}
