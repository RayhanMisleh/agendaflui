import Link from 'next/link'
import { ShoppingBag } from 'lucide-react'
import type { PublicProduct } from '@/server/domain/store/products'
import { formatMoney } from '@/ui/format'
import { MaisUm } from './MaisUm'
import { nomeSemQuebra } from './nome'
import { descontoDe } from './preco'

/**
 * Um produto da vitrine, em caixa branca: foto quadrada (selo de desconto ou "Esgotado" no alto, o "+" no canto de baixo), a linha do
 * preço (o final em destaque e o antigo riscado ao lado, sem repetir o "R$") e o nome em até 2 linhas. O "+" fica por cima da foto, fora
 * do link. No código o nome vem antes do preço, para o link começar por ele no leitor de tela.
 */
export function ProdutoCartao({ slug, produto }: { slug: string; produto: PublicProduct }) {
  const imagem = produto.images[0]?.url ?? null
  const desconto = descontoDe(produto)
  const antigo = produto.promoPriceCents !== null ? formatMoney(produto.priceCents) : null
  return (
    <li className={produto.available ? 'af-cl-product' : 'af-cl-product af-cl-product--out'}>
      <Link href={`/${slug}/loja/produto/${produto.id}`} className="af-cl-product__link">
        <span className="af-cl-product__media" aria-hidden="true">
          {imagem ? (
            // eslint-disable-next-line @next/next/no-img-element -- a imagem vem do armazenamento da conta
            <img src={imagem} alt="" loading="lazy" />
          ) : (
            <ShoppingBag size={40} strokeWidth={1.5} />
          )}
          {produto.available ? (desconto ? <span className="af-cl-product__badge">-{desconto}%</span> : null) : <span className="af-cl-product__soldout">Esgotado</span>}
        </span>
        <span className="af-cl-product__name">
          {nomeSemQuebra(produto.name)}
          {produto.available ? null : <span className="af-sr"> (esgotado)</span>}
        </span>
        <span className="af-cl-product__price">
          <span className="af-cl-product__final">{formatMoney(produto.finalPriceCents)}</span>
          {antigo !== null ? (
            <s className="af-cl-product__old">
              <span className="af-sr">antes {antigo}</span>
              <span aria-hidden="true">{antigo.replace(/^R\$\s*/, '')}</span>
            </s>
          ) : null}
        </span>
      </Link>
      {produto.available ? (
        <div className="af-cl-product__over">
          <MaisUm slug={slug} productId={produto.id} nome={produto.name} />
        </div>
      ) : null}
    </li>
  )
}
