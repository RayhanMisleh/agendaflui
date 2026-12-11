// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { ToastProvider } from '@/ui/components'
import type { OrderView } from '@/server/domain/store/orders'

const m = vi.hoisted(() => ({
  listCategories: vi.fn(),
  listPublicProducts: vi.fn(),
  listOrders: vi.fn(),
  getOrder: vi.fn(),
  refreshMyOrderPayment: vi.fn(),
}))
vi.mock('@/server/auth/guards', () => ({ requireCustomer: async () => ({ ctx: {}, customerId: 'c1', person: { name: 'Maria' } }) }))
vi.mock('@/app/app/[slug]/_lib/modulos', () => ({ modulosDaLoja: async () => ({ store: true }) }))
vi.mock('@/app/app/[slug]/_lib/loja', () => ({ metadataDaLoja: async () => ({}) }))
vi.mock('@/app/app/[slug]/(area)/loja/_lib/carrinho', () => ({ readCart: async () => [], totalDeUnidades: () => 0 }))
vi.mock('@/server/domain/store/categories', () => ({ listCategories: m.listCategories }))
vi.mock('@/server/domain/store/products', () => ({ listPublicProducts: m.listPublicProducts }))
vi.mock('@/server/domain/store/orders', () => ({ listOrders: m.listOrders, getOrder: m.getOrder }))
vi.mock('@/server/domain/store/checkout', () => ({ refreshMyOrderPayment: m.refreshMyOrderPayment }))
vi.mock('@/app/app/[slug]/(area)/loja/pedidos/actions', () => ({ pagarPedido: vi.fn(), cancelarPedido: vi.fn() }))

import LojaVitrinePage from '@/app/app/[slug]/(area)/loja/(indice)/page'
import PedidosPage from '@/app/app/[slug]/(area)/loja/pedidos/(indice)/page'
import PedidoPage from '@/app/app/[slug]/(area)/loja/pedidos/[id]/page'

const produto = (id: string, name: string) => ({ id, name, description: null, priceCents: 1000, promoPriceCents: null, finalPriceCents: 1000, available: true, maxQuantity: 5, images: [] })
const pedido = (o: Partial<OrderView> = {}): OrderView =>
  ({
    id: 'o1',
    number: 1001,
    status: 'AWAITING_PAYMENT',
    fulfillmentStatus: 'PENDING',
    deliveryMethod: 'PICKUP',
    items: [],
    itemsCents: 1000,
    shippingCents: 0,
    totalCents: 1000,
    shipping: null,
    address: null,
    pickupInstructions: null,
    customerNote: null,
    createdLabel: '17/11/2026 11:00',
    expiresLabel: '17/11/2026 12:00',
    cancelReason: null,
    canCancel: true,
    canPay: true,
    ...o,
  }) as OrderView

const abrir = async (pagina: Promise<ReactElement>) => render(<ToastProvider>{await pagina}</ToastProvider>)
const busca = (q: Record<string, string>) => Promise.resolve(q)

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset()
  m.listCategories.mockResolvedValue([{ id: 'cat-1', name: 'Rações', displayOrder: 1, productCount: 3, archivedAt: null }])
})

describe('vitrine da Loja', () => {
  test('a primeira página leva à próxima sem prometer "carregar mais" (a lista não soma)', async () => {
    m.listPublicProducts.mockResolvedValue({ items: [produto('p1', 'Shampoo')], nextCursor: 'cur-2' })
    await abrir(LojaVitrinePage({ params: Promise.resolve({ slug: 'loja-a' }), searchParams: busca({}) }))
    expect(screen.queryByText('Carregar mais')).toBeNull()
    expect(screen.getByRole('link', { name: /Próxima página/ })).toHaveAttribute('href', '/loja-a/loja?cursor=cur-2')
    expect(screen.queryByRole('link', { name: /Voltar ao início/ })).toBeNull()
  })

  test('numa página adiante: volta ao início mantendo a categoria', async () => {
    m.listPublicProducts.mockResolvedValue({ items: [produto('p21', 'Coleira')], nextCursor: null })
    await abrir(LojaVitrinePage({ params: Promise.resolve({ slug: 'loja-a' }), searchParams: busca({ categoria: 'cat-1', cursor: 'cur-2' }) }))
    expect(screen.getByRole('link', { name: /Voltar ao início/ })).toHaveAttribute('href', '/loja-a/loja?categoria=cat-1')
    expect(screen.queryByRole('link', { name: /Próxima página/ })).toBeNull()
  })

  test('categoria sem produto: o título não diz que a loja inteira está vazia', async () => {
    m.listPublicProducts.mockResolvedValue({ items: [], nextCursor: null })
    await abrir(LojaVitrinePage({ params: Promise.resolve({ slug: 'loja-a' }), searchParams: busca({ categoria: 'cat-1' }) }))
    expect(screen.getByText('Nada nesta categoria por enquanto.')).toBeInTheDocument()
    expect(screen.queryByText('A loja ainda não tem produtos à venda.')).toBeNull()
  })

  test('loja vazia, sem filtro, continua dizendo que não há produtos', async () => {
    m.listPublicProducts.mockResolvedValue({ items: [], nextCursor: null })
    await abrir(LojaVitrinePage({ params: Promise.resolve({ slug: 'loja-a' }), searchParams: busca({}) }))
    expect(screen.getByText('A loja ainda não tem produtos à venda.')).toBeInTheDocument()
  })
})

describe('Meus pedidos', () => {
  test('a lista anda por página, com volta ao início', async () => {
    m.listOrders.mockResolvedValue({ items: [pedido()], nextCursor: 'cur-3' })
    await abrir(PedidosPage({ params: Promise.resolve({ slug: 'loja-a' }), searchParams: busca({ cursor: 'cur-2' }) }))
    expect(screen.queryByText('Carregar mais')).toBeNull()
    expect(screen.getByRole('link', { name: /Próxima página/ })).toHaveAttribute('href', '/loja-a/loja/pedidos?cursor=cur-3')
    expect(screen.getByRole('link', { name: /Voltar ao início/ })).toHaveAttribute('href', '/loja-a/loja/pedidos')
  })
})

describe('pedido: pagamento que não abriu', () => {
  test('falha passageira do Mercado Pago: convida a tocar em "Pagar agora", sem dizer que a loja não recebe pagamento', async () => {
    m.refreshMyOrderPayment.mockResolvedValue(pedido())
    await abrir(PedidoPage({ params: Promise.resolve({ slug: 'loja-a', id: 'o1' }), searchParams: busca({ pagamento: 'falhou' }) }))
    expect(screen.getByText('Não deu para abrir o pagamento agora. Toque em "Pagar agora" para tentar de novo.')).toBeInTheDocument()
    expect(screen.queryByText(/ainda não recebe pagamento/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Pagar agora' })).toBeInTheDocument()
  })

  test('loja sem pagamento configurado: mantém o aviso de falar com a loja', async () => {
    m.refreshMyOrderPayment.mockResolvedValue(pedido())
    await abrir(PedidoPage({ params: Promise.resolve({ slug: 'loja-a', id: 'o1' }), searchParams: busca({ pagamento: 'indisponivel' }) }))
    expect(screen.getByText('A loja ainda não recebe pagamento por aqui. Fale com a loja.')).toBeInTheDocument()
  })
})
