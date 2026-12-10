import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireCustomer } from '@/server/auth/guards'
import { DomainError } from '@/server/domain/errors'
import { listCategories } from '@/server/domain/store/categories'
import { getPublicProduct, listPublicProducts } from '@/server/domain/store/products'
import { getStoreOptions } from '@/server/domain/store/settings'
import { Truck, Store } from 'lucide-react'
import { formatMoney } from '@/ui/format'
import { ClientePagina } from '@/ui/shells'
import { modulosDaLoja } from '../../../../_lib/modulos'
import { ModuloDesligado } from '../../../../_lib/ModuloDesligado'
import { metadataDaLoja } from '../../../../_lib/loja'
import { BotaoDoCarrinho } from '../../_lib/BotaoDoCarrinho'
import { Galeria } from '../../_lib/Galeria'
import { PorNoCarrinho } from '../../_lib/PorNoCarrinho'
import { ProdutoCartao } from '../../_lib/ProdutoCartao'
import { descontoDe } from '../../_lib/preco'
import { readCart, totalDeUnidades } from '../../_lib/carrinho'

type Props = { params: Promise<{ slug: string; id: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metadataDaLoja((await params).slug, 'Loja')
}

/** Um produto: foto, categoria, nome, preço, estoque, descrição, compra, formas de receber e parecidos. Produto que não é desta loja ou saiu do ar: não encontrado. */
export default async function ProdutoPage({ params }: Props) {
  const { slug, id } = await params
  const visit = await requireCustomer(slug, `/${slug}/loja/produto/${id}`)
  if (!(await modulosDaLoja(visit)).store) {
    return (
      <ClientePagina title="Loja">
        <ModuloDesligado slug={slug} what="Loja" />
      </ClientePagina>
    )
  }
  let produto
  try {
    produto = await getPublicProduct(visit.ctx, id)
  } catch (err) {
    if (err instanceof DomainError && err.code === 'not_found') notFound()
    throw err
  }
  const [linhas, opcoes, categorias, parecidos] = await Promise.all([
    readCart(visit.customerId),
    getStoreOptions(visit.ctx),
    produto.categoryId ? listCategories(visit.ctx) : Promise.resolve([]),
    produto.categoryId ? listPublicProducts(visit.ctx, { categoryId: produto.categoryId, limit: 5 }) : Promise.resolve({ items: [] }),
  ])
  const unidades = totalDeUnidades(linhas)
  const noCarrinho = linhas.find((l) => l.productId === produto.id)?.quantity ?? 0
  const categoria = categorias.find((c) => c.id === produto.categoryId)?.name ?? null
  const desconto = descontoDe(produto)
  const outros = parecidos.items.filter((p) => p.id !== produto.id).slice(0, 4)
  const ultimas = produto.available && produto.maxQuantity <= 3
  return (
    <ClientePagina title={produto.name} hideTitle back={{ href: `/${slug}/loja`, label: 'Loja' }} actions={<BotaoDoCarrinho slug={slug} unidades={unidades} />}>
      <div className="af-cl-pdp">
        <Galeria imagens={produto.images} nome={produto.name} />
        <div className="af-cl-pdp__info">
          <div className="af-cl-pdp__head">
            {categoria ? <p className="af-cl-pdp__category">{categoria}</p> : null}
            <p className="af-cl-pdp__name" aria-hidden="true">
              {produto.name}
            </p>
            <p className="af-cl-pdp__price">
              {produto.promoPriceCents !== null ? <s className="af-cl-product__old">{formatMoney(produto.priceCents)}</s> : null}
              <span>{formatMoney(produto.finalPriceCents)}</span>
              {desconto ? <span className="af-cl-pdp__off">-{desconto}%</span> : null}
            </p>
            <p className={produto.available ? (ultimas ? 'af-cl-pdp__stock af-cl-pdp__stock--low' : 'af-cl-pdp__stock') : 'af-cl-pdp__stock af-cl-pdp__stock--out'}>
              {!produto.available ? 'Esgotado' : ultimas ? (produto.maxQuantity === 1 ? 'Última unidade' : `Últimas ${produto.maxQuantity} unidades`) : 'Em estoque'}
            </p>
          </div>
          {produto.description ? <p className="af-cl-pdp__desc">{produto.description}</p> : null}
          <PorNoCarrinho slug={slug} productId={produto.id} max={produto.maxQuantity} noCarrinho={noCarrinho} />
          {opcoes.pickup.enabled || opcoes.shipping.enabled ? (
            <ul className="af-cl-pdp__ways" aria-label="Formas de receber">
              {opcoes.pickup.enabled ? (
                <li>
                  <Store size={18} aria-hidden="true" />
                  <span>
                    <strong>Retirar na loja</strong>
                    {opcoes.pickup.instructions ? <span className="af-cl-pdp__way-text">{opcoes.pickup.instructions}</span> : null}
                  </span>
                </li>
              ) : null}
              {opcoes.shipping.enabled ? (
                <li>
                  <Truck size={18} aria-hidden="true" />
                  <span>
                    <strong>Receber em casa</strong>
                    <span className="af-cl-pdp__way-text">O frete é calculado no carrinho pelo seu CEP.</span>
                  </span>
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
      </div>
      {outros.length > 0 ? (
        <section aria-labelledby="pdp-parecidos" className="af-cl-pdp__more">
          <h2 id="pdp-parecidos" className="af-cl-section">
            Você também pode gostar
          </h2>
          <ul className="af-cl-products">
            {outros.map((p) => (
              <ProdutoCartao key={p.id} slug={slug} produto={p} />
            ))}
          </ul>
        </section>
      ) : null}
    </ClientePagina>
  )
}
