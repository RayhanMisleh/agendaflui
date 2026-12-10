// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { BotaoDoCarrinho } from '@/app/app/[slug]/(area)/loja/_lib/BotaoDoCarrinho'
import { ProdutoCartao } from '@/app/app/[slug]/(area)/loja/_lib/ProdutoCartao'
import { colunasDaGrade } from '@/app/app/[slug]/(area)/loja/_lib/GradeDeProdutos'
import { nomeSemQuebra } from '@/app/app/[slug]/(area)/loja/_lib/nome'
import { descontoDe } from '@/app/app/[slug]/(area)/loja/_lib/preco'
import { ToastProvider } from '@/ui/components'
import { ClientePagina } from '@/ui/shells'
import { ExcluirLojaSecao } from '@/app/app/conta/_partes/ExcluirLojaSecao'

vi.mock('@/app/app/[slug]/(area)/loja/actions', () => ({ porNoCarrinho: vi.fn() }))

const produto = { id: 'p1', categoryId: null, name: 'Ração premium', description: null, priceCents: 10000, promoPriceCents: 8900, finalPriceCents: 8900, available: true, maxQuantity: 5, images: [] }

describe('descontoDe', () => {
  test('percentual inteiro da promoção; sem promoção, nulo', () => {
    expect(descontoDe(produto)).toBe(11)
    expect(descontoDe({ ...produto, promoPriceCents: null, finalPriceCents: 10000 })).toBeNull()
  })
})

describe('nomeSemQuebra', () => {
  test.each([
    ['Ração para cães adultos 10,1 kg', 'Ração para cães adultos 10,1\u00a0kg'],
    ['Guia de nylon 1,5 m', 'Guia de nylon 1,5\u00a0m'],
    ['Shampoo 500  ML neutro', 'Shampoo 500\u00a0ML neutro'],
    ['Biscoitos 500 g, 2 unidades', 'Biscoitos 500\u00a0g, 2\u00a0unidades'],
  ])('%s: o número fica preso à unidade', (nome, esperado) => expect(nomeSemQuebra(nome)).toBe(esperado))

  test.each(['Coleira 2 metais', 'Kit 3 gatos', 'Corda 2 mãos', 'Bolinha de tênis'])('%s: fica como está', (nome) => expect(nomeSemQuebra(nome)).toBe(nome))
})

describe('colunasDaGrade', () => {
  test('a opção que deixa menos vagas na última linha; no empate, a primeira', () => {
    expect([14, 20, 16, 8, 5, 4].map((n) => colunasDaGrade(n, [5, 4]))).toEqual([5, 5, 4, 4, 5, 4])
    expect([14, 20, 6, 3].map((n) => colunasDaGrade(n, [4, 3]))).toEqual([3, 4, 3, 3])
  })
})

describe('ProdutoCartao', () => {
  test('o link começa pelo nome e traz os dois preços; o "+" fica fora dele', () => {
    render(<ToastProvider><ul><ProdutoCartao slug="a" produto={produto} /></ul></ToastProvider>)
    const link = screen.getByRole('link', { name: /^Ração premium\s*R\$\s89,00\s*antes R\$\s100,00$/ })
    expect(link).toHaveAttribute('href', '/a/loja/produto/p1')
    expect(link).not.toContainElement(screen.getByRole('button'))
  })

  test('selo de desconto e botão "+" que põe no carrinho', () => {
    render(<ToastProvider><ul><ProdutoCartao slug="a" produto={produto} /></ul></ToastProvider>)
    expect(screen.getByText('-11%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pôr Ração premium no carrinho' })).toBeInTheDocument()
  })

  test('esgotado: sem botão e com o aviso', () => {
    render(<ToastProvider><ul><ProdutoCartao slug="a" produto={{ ...produto, available: false, maxQuantity: 0 }} /></ul></ToastProvider>)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Esgotado')).toBeInTheDocument()
  })
})

describe('BotaoDoCarrinho', () => {
  test('só o ícone, com a contagem no nome e no selo', () => {
    render(<BotaoDoCarrinho slug="a" unidades={3} />)
    const link = screen.getByRole('link', { name: 'Carrinho, 3 unidades' })
    expect(link).toHaveAttribute('href', '/a/loja/carrinho')
    expect(link).toHaveTextContent('3')
  })

  test('vazio: sem selo', () => {
    render(<BotaoDoCarrinho slug="a" unidades={0} />)
    expect(screen.getByRole('link', { name: 'Carrinho' })).toHaveTextContent('')
  })
})

describe('ClientePagina com título escondido e voltar', () => {
  test('as ações (o carrinho) ficam na linha do voltar', () => {
    render(
      <ClientePagina title="Produto" hideTitle back={{ href: '/a/loja', label: 'Loja' }} actions={<button>Ação</button>}>
        <p>corpo</p>
      </ClientePagina>,
    )
    expect(screen.getByRole('link', { name: /Loja/ }).parentElement).toContainElement(screen.getByRole('button', { name: 'Ação' }))
  })
})

describe('ExcluirLojaSecao', () => {
  test('uma linha por loja, levando à confirmação da loja', () => {
    render(<ExcluirLojaSecao stores={[{ businessId: '1', slug: 'a', name: 'Loja A' }, { businessId: '2', slug: 'b', name: 'Loja B' }]} />)
    expect(screen.getByRole('link', { name: /Loja A/ })).toHaveAttribute('href', '/a/mais/excluir')
    expect(screen.getByRole('link', { name: /Loja B/ })).toHaveAttribute('href', '/b/mais/excluir')
  })
})
