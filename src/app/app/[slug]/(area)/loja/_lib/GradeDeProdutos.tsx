import type { CSSProperties } from 'react'
import type { PublicProduct } from '@/server/domain/store/products'
import { ProdutoCartao } from './ProdutoCartao'

/** Entre as opções, a quantidade de colunas que deixa menos espaço vago na última linha (no empate, a primeira). */
export function colunasDaGrade(total: number, opcoes: readonly [number, ...number[]]): number {
  const vagas = (colunas: number) => (colunas - (total % colunas)) % colunas
  return opcoes.reduce((melhor, c) => (vagas(c) < vagas(melhor) ? c : melhor), opcoes[0])
}

/** A grade de produtos da vitrine e de "Você também pode gostar": 2 colunas no celular, 3 ou 4 no tablet e 4 ou 5 no computador, o que encher melhor a última linha. */
export function GradeDeProdutos({ slug, produtos }: { slug: string; produtos: PublicProduct[] }) {
  const colunas = { '--cols-tablet': colunasDaGrade(produtos.length, [4, 3]), '--cols-pc': colunasDaGrade(produtos.length, [5, 4]) } as CSSProperties
  return (
    <ul className="af-cl-products" style={colunas}>
      {produtos.map((p) => (
        <ProdutoCartao key={p.id} slug={slug} produto={p} />
      ))}
    </ul>
  )
}
