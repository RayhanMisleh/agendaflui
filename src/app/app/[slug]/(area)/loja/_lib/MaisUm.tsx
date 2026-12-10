'use client'
import { useActionState } from 'react'
import { Check, Plus } from 'lucide-react'
import { ESTADO_VAZIO } from '../../../_lib/estado'
import { porNoCarrinho } from '../actions'

/** O "+" do cartão: põe 1 unidade no carrinho sem sair da vitrine; o resultado vai em texto para o leitor de tela. */
export function MaisUm({ slug, productId, nome }: { slug: string; productId: string; nome: string }) {
  const [estado, action, pending] = useActionState(porNoCarrinho.bind(null, slug), ESTADO_VAZIO)
  return (
    <form action={action} className="af-cl-product__add">
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="quantity" value="1" />
      <button type="submit" className="af-cl-product__plus" aria-label={`Pôr ${nome} no carrinho`} disabled={pending} data-done={estado.ok || undefined}>
        {estado.ok ? <Check size={20} aria-hidden="true" /> : <Plus size={20} aria-hidden="true" />}
      </button>
      <span className="af-sr" role={estado.ok ? 'status' : 'alert'}>
        {estado.message}
      </span>
    </form>
  )
}
