'use server'
import { redirect } from 'next/navigation'
import { assertCustomerRate } from '@/server/auth/customer-access'
import { DomainError } from '@/server/domain/errors'
import { createAddress, deleteAddress, updateAddress } from '@/server/domain/store/addresses'
import { assertCartQuantity, cartQuantityChange, MAX_LINES } from '@/server/domain/store/cart'
import { startCheckout } from '@/server/domain/store/checkout'
import { createOrder, type Delivery } from '@/server/domain/store/orders'
import { feito, ler } from '@/app/_lib/campos'
import { clienteAction } from '../../_lib/acao'
import { atualizarLoja } from '../../_lib/revalidar'
import { readCart, writeCart } from './_lib/carrinho'

/*
 * Ações do carrinho da Loja. O carrinho é um cookie `httpOnly` por loja e por cliente; antes de gravar, o produto é conferido
 * no banco (à venda, desta loja, com estoque; diminuir nunca é recusado por estoque): nada de preço nem de nome vem do formulário. O pedido lê o carrinho do cookie, e o frete
 * vai assinado no `quoteToken` da cotação. Endereços: só os do próprio cliente (o domínio confere).
 */

const quantidadeDe = (texto: string | undefined): number => (/^\d{1,3}$/.test((texto ?? '').trim()) ? Number((texto ?? '').trim()) : 0)

export const porNoCarrinho = clienteAction(
  (fd) => ler(fd, ['productId', 'quantity']),
  async (v, c) => {
    const slug = v.store.slug
    const linhas = await readCart(v.customerId)
    const atual = linhas.find((l) => l.productId === (c.productId ?? '').toLowerCase())
    const noCarrinho = atual?.quantity ?? 0
    const produto = await assertCartQuantity(v.ctx, c.productId ?? '', noCarrinho + quantidadeDe(c.quantity), noCarrinho)
    if (!atual && linhas.length >= MAX_LINES) throw new DomainError('conflict', 'O carrinho aceita até 20 produtos diferentes. Tire um para pôr este.')
    const proximas = atual ? linhas.map((l) => (l.productId === atual.productId ? { ...l, quantity: l.quantity + quantidadeDe(c.quantity) } : l)) : [...linhas, { productId: produto.id, quantity: quantidadeDe(c.quantity) }]
    await writeCart(slug, v.customerId, proximas)
    atualizarLoja()
    return `Pôs ${produto.name} no carrinho.`
  },
  (mensagem, c) => feito(mensagem, c),
)

export const mudarQuantidade = clienteAction(
  (fd) => ler(fd, ['productId', 'quantity']),
  async (v, c) => {
    const quantidade = quantidadeDe(c.quantity)
    const id = (c.productId ?? '').toLowerCase()
    const linhas = await readCart(v.customerId)
    const atual = linhas.find((l) => l.productId === id)
    if (!atual) throw new DomainError('not_found', 'Este item não está no seu carrinho.')
    // Zero tira o item (o "−" em 1 unidade).
    if (quantidade === 0) await writeCart(v.store.slug, v.customerId, linhas.filter((l) => l.productId !== id))
    else {
      const gravar = await cartQuantityChange(v.ctx, id, atual.quantity, quantidade)
      await writeCart(v.store.slug, v.customerId, linhas.map((l) => (l.productId === id ? { ...l, quantity: gravar } : l)))
    }
    atualizarLoja()
    return 'Carrinho atualizado.'
  },
  (mensagem, c) => feito(mensagem, c),
)

export const tirarDoCarrinho = clienteAction(
  (fd) => ler(fd, ['productId']),
  async (v, c) => {
    const id = (c.productId ?? '').toLowerCase()
    await writeCart(v.store.slug, v.customerId, (await readCart(v.customerId)).filter((l) => l.productId !== id))
    atualizarLoja()
    return 'Item tirado do carrinho.'
  },
  (mensagem, c) => feito(mensagem, c),
)

/** Recusas do pedido que a tela resolve sozinha calculando o frete de novo (`values.recotar`), com a frase do que houve. */
const COTACAO_RECUSADA: Partial<Record<string, string>> = {
  quote_expired: 'A cotação do frete venceu. O frete foi calculado de novo: confira e toque outra vez em "Ir para o pagamento".',
  invalid_quote: 'O carrinho ou o endereço mudou depois da cotação. O frete foi calculado de novo: confira e toque outra vez em "Ir para o pagamento".',
}

type Pedido = { tipo: 'feito'; orderId: string; checkoutUrl: string | null; pagamentoFalhou: boolean; slug: string } | { tipo: 'recotar'; mensagem: string }

/**
 * Faz o pedido com o carrinho do cookie e leva ao pagamento (Mercado Pago). O pedido é criado antes: se o pagamento não está
 * disponível, ele fica aguardando e a tela do pedido explica (`?pagamento=indisponivel` quando a loja não recebe pagamento,
 * `?pagamento=falhou` quando o Mercado Pago não respondeu agora). O carrinho só esvazia depois do pedido gravado. A chave de
 * idempotência (`key`) faz o toque duplo gravar um pedido só; `subtotalVisto` é o valor dos itens que a tela mostrou (preço
 * mudado é recusado e a página relê o carrinho). Cotação vencida ou que não vale mais volta com `values.recotar`, para a tela
 * calcular o frete de novo.
 */
export const fazerPedido = clienteAction(
  (fd) => ler(fd, ['delivery', 'addressId', 'quoteToken', 'note', 'key', 'subtotalVisto']),
  async (v, c): Promise<Pedido> => {
    await assertCustomerRate(v, 'order', v.ctx.clock())
    const linhas = await readCart(v.customerId)
    if (linhas.length === 0) throw new DomainError('conflict', 'Seu carrinho está vazio. Se você acabou de fazer o pedido, ele está em Meus pedidos.')
    const entrega: Delivery = c.delivery === 'SHIPPING' ? { method: 'SHIPPING', addressId: c.addressId ?? '', quoteToken: c.quoteToken ?? '' } : { method: 'PICKUP' }
    const chave = (c.key ?? '').trim()
    const visto = /^\d{1,10}$/.test(c.subtotalVisto ?? '') ? Number(c.subtotalVisto) : undefined
    let order
    try {
      ;({ order } = await createOrder(v.ctx, {
        lines: linhas,
        delivery: entrega,
        note: (c.note ?? '').trim() === '' ? null : (c.note ?? ''),
        ...(chave !== '' ? { idempotencyKey: chave } : {}),
        ...(visto !== undefined ? { expectedItemsCents: visto } : {}),
      }))
    } catch (err) {
      if (!(err instanceof DomainError)) throw err
      const recotar = err.reason ? COTACAO_RECUSADA[err.reason] : undefined
      // Preço mudado ou cotação recusada: a página relê o carrinho, e o resumo mostra o valor de agora.
      if (recotar || err.reason === 'changed') atualizarLoja()
      if (recotar) return { tipo: 'recotar', mensagem: recotar }
      throw err
    }
    await writeCart(v.store.slug, v.customerId, [])
    atualizarLoja()
    try {
      const pagamento = await startCheckout(v.ctx, order.id, { backPath: `/${v.store.slug}/loja/pedidos/${order.id}` })
      return { tipo: 'feito', orderId: order.id, checkoutUrl: pagamento.checkoutUrl, pagamentoFalhou: false, slug: v.store.slug }
    } catch (err) {
      if (!(err instanceof DomainError) || err.reason !== 'payment_unavailable') throw err
      return { tipo: 'feito', orderId: order.id, checkoutUrl: null, pagamentoFalhou: err.details?.['temporary'] === true, slug: v.store.slug }
    }
  },
  (r, c) => {
    if (r.tipo === 'recotar') {
      // O token velho não volta à tela (nem nos valores): a tela pede outro.
      const valores = Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'quoteToken'))
      return { ok: false, message: r.mensagem, fields: {}, values: { ...valores, recotar: '1' } }
    }
    redirect(r.checkoutUrl ?? `/${r.slug}/loja/pedidos/${r.orderId}?pagamento=${r.pagamentoFalhou ? 'falhou' : 'indisponivel'}`)
  },
)

const ENDERECO = ['id', 'label', 'recipientName', 'postalCode', 'street', 'number', 'complement', 'district', 'city', 'state'] as const

/** Cria ou edita um endereço do próprio cliente (com `id`, edita; o domínio recusa o de outro cliente como "não encontrado"). */
export const salvarEndereco = clienteAction(
  (fd) => ler(fd, ENDERECO, ['isDefault']),
  async (v, c) => {
    const dados = {
      label: c.label ?? '',
      recipientName: c.recipientName ?? '',
      postalCode: c.postalCode ?? '',
      street: c.street ?? '',
      number: c.number ?? '',
      complement: c.complement ?? '',
      district: c.district ?? '',
      city: c.city ?? '',
      state: c.state ?? '',
      isDefault: c.isDefault === 'on',
    }
    const endereco = (c.id ?? '') === '' ? await createAddress(v.ctx, { ...dados, label: dados.label || null, complement: dados.complement || null }) : await updateAddress(v.ctx, c.id ?? '', { ...dados, label: dados.label || null, complement: dados.complement || null })
    atualizarLoja()
    return endereco.id
  },
  (id, c) => feito('Endereço salvo.', c, { id }),
)

export const apagarEndereco = clienteAction(
  (fd) => ler(fd, ['id']),
  async (v, c) => {
    await deleteAddress(v.ctx, c.id ?? '')
    atualizarLoja()
    return 'Endereço apagado.'
  },
  (mensagem, c) => feito(mensagem, c),
)
