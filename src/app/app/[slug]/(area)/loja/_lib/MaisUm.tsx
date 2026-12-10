'use client'
import { useActionState, useEffect } from 'react'
import { Check, Plus } from 'lucide-react'
import { useToast } from '@/ui/components'
import { ESTADO_VAZIO } from '../../../_lib/estado'
import { porNoCarrinho } from '../actions'

/**
 * O "+" do cartão: põe 1 unidade no carrinho sem sair da vitrine. A recusa (estoque, limite de produtos, rede) aparece num aviso
 * visível; o sucesso vai em texto para o leitor de tela. Enquanto envia o botão usa `aria-disabled` (e ignora o toque), para não
 * tirar o foco do teclado.
 */
export function MaisUm({ slug, productId, nome }: { slug: string; productId: string; nome: string }) {
  const [estado, action, pending] = useActionState(porNoCarrinho.bind(null, slug), ESTADO_VAZIO)
  const avisar = useToast()
  useEffect(() => {
    if (!estado.ok && estado.message) avisar({ tone: 'danger', message: estado.message })
  }, [estado, avisar])
  return (
    <form action={action} className="af-cl-product__add">
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="quantity" value="1" />
      <button
        type="submit"
        className="af-cl-product__plus"
        aria-label={`Pôr ${nome} no carrinho`}
        aria-disabled={pending || undefined}
        onClick={(e) => {
          if (pending) e.preventDefault()
        }}
        data-done={estado.ok || undefined}
      >
        {estado.ok ? <Check size={20} aria-hidden="true" /> : <Plus size={20} aria-hidden="true" />}
      </button>
      {estado.ok ? (
        <span className="af-sr" role="status">
          {estado.message}
        </span>
      ) : null}
    </form>
  )
}
