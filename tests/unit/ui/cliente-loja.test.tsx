// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MaisUm } from '@/app/app/[slug]/(area)/loja/_lib/MaisUm'
import { PorNoCarrinho } from '@/app/app/[slug]/(area)/loja/_lib/PorNoCarrinho'
import { EnderecosLista } from '@/app/app/[slug]/(area)/loja/enderecos/EnderecosLista'
import { ToastProvider } from '@/ui/components'

const acoes = vi.hoisted(() => ({ porNoCarrinho: vi.fn(), apagarEndereco: vi.fn(), salvarEndereco: vi.fn() }))
vi.mock('@/app/app/[slug]/(area)/loja/actions', () => acoes)
vi.mock('@/app/app/[slug]/(area)/loja/consultas', () => ({ buscarCep: vi.fn(), cotarFrete: vi.fn() }))

const casa = { id: 'a1', label: 'Casa', recipientName: 'Maria', postalCode: '20040-020', street: 'Rua da Quitanda', number: '10', complement: null, district: 'Centro', city: 'Rio de Janeiro', state: 'RJ', isDefault: true }

beforeEach(() => {
  acoes.porNoCarrinho.mockReset()
  acoes.apagarEndereco.mockReset()
})

describe('PorNoCarrinho', () => {
  test('desconta o que já está no carrinho: com 3 em estoque e 2 no carrinho, só dá para escolher 1', () => {
    render(<PorNoCarrinho slug="loja-a" productId="p1" max={3} noCarrinho={2} />)
    expect(screen.getByText('Você já tem 2 no carrinho.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aumentar' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Pôr no carrinho' })).toBeEnabled()
  })

  test('com todo o estoque no carrinho: não deixa pôr mais e leva ao carrinho', () => {
    render(<PorNoCarrinho slug="loja-a" productId="p1" max={3} noCarrinho={3} />)
    expect(screen.getByText(/Você já tem 3 no carrinho: é tudo o que dá para comprar agora/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver carrinho' })).toHaveAttribute('href', '/loja-a/loja/carrinho')
    expect(screen.queryByRole('button', { name: 'Pôr no carrinho' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Esgotado' })).toBeNull()
  })

  test('esgotado continua "Esgotado"; sem nada no carrinho não fala do carrinho', () => {
    const { unmount } = render(<PorNoCarrinho slug="loja-a" productId="p1" max={0} noCarrinho={0} />)
    expect(screen.getByRole('button', { name: 'Esgotado' })).toBeDisabled()
    unmount()
    render(<PorNoCarrinho slug="loja-a" productId="p1" max={5} />)
    expect(screen.queryByText(/no carrinho\./)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar' }))
    expect(screen.getByRole('group', { name: 'Quantidade' })).toHaveTextContent('2')
  })
})

describe('MaisUm (o "+" do catálogo)', () => {
  const vazio = { fields: {}, values: {} }
  const ver = () =>
    render(
      <ToastProvider>
        <MaisUm slug="loja-a" productId="p1" nome="Ração" />
      </ToastProvider>,
    )

  test('a recusa aparece num aviso visível, não só para o leitor de tela', async () => {
    acoes.porNoCarrinho.mockResolvedValue({ ...vazio, ok: false, message: 'Você já tem 1 de Ração no carrinho: não dá para pôr mais.' })
    ver()
    fireEvent.click(screen.getByRole('button', { name: 'Pôr Ração no carrinho' }))
    const aviso = await screen.findByText(/Você já tem 1 de Ração no carrinho/)
    expect(aviso.closest('.af-sr')).toBeNull()
    expect(aviso.closest('.af-toast')).not.toBeNull()
  })

  test('enquanto envia o botão fica aria-disabled (não disabled, o foco fica) e o segundo toque é ignorado', async () => {
    let termina: (v: unknown) => void = () => undefined
    acoes.porNoCarrinho.mockReturnValue(new Promise((r) => (termina = r)))
    ver()
    const botao = screen.getByRole('button', { name: 'Pôr Ração no carrinho' })
    botao.focus()
    fireEvent.click(botao)
    await waitFor(() => expect(botao).toHaveAttribute('aria-disabled', 'true'))
    expect(botao).not.toBeDisabled()
    expect(botao).toHaveFocus()
    fireEvent.click(botao)
    expect(acoes.porNoCarrinho).toHaveBeenCalledTimes(1)
    termina({ ...vazio, ok: true, message: 'Pôs Ração no carrinho.' })
    await waitFor(() => expect(botao).not.toHaveAttribute('aria-disabled'))
  })
})

describe('EnderecosLista: apagar', () => {
  test('apagou: a confirmação fecha e o aviso é de sucesso (não de erro)', async () => {
    acoes.apagarEndereco.mockResolvedValue({ ok: true, message: 'Endereço apagado.', fields: {}, values: { id: 'a1' } })
    render(
      <ToastProvider>
        <EnderecosLista slug="loja-a" enderecos={[casa]} nomeInicial="Maria" />
      </ToastProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Apagar Casa' }))
    const dialogo = screen.getByRole('dialog')
    expect(dialogo).toHaveAttribute('open')
    fireEvent.click(screen.getByRole('button', { name: 'Apagar endereço' }))
    await waitFor(() => expect(acoes.apagarEndereco).toHaveBeenCalledTimes(1))
    expect(acoes.apagarEndereco.mock.calls[0]?.[0]).toBe('loja-a')
    expect((acoes.apagarEndereco.mock.calls[0]?.[2] as FormData).get('id')).toBe('a1')
    await waitFor(() => expect(dialogo).not.toHaveAttribute('open'))
    expect(await screen.findByText('Endereço apagado.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('não apagou: a confirmação fica aberta com o erro', async () => {
    acoes.apagarEndereco.mockResolvedValue({ ok: false, message: 'Endereço não encontrado.', fields: {}, values: { id: 'a1' } })
    render(
      <ToastProvider>
        <EnderecosLista slug="loja-a" enderecos={[casa]} nomeInicial="Maria" />
      </ToastProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Apagar Casa' }))
    fireEvent.click(screen.getByRole('button', { name: 'Apagar endereço' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Endereço não encontrado.')
    expect(screen.getByRole('dialog')).toHaveAttribute('open')
  })
})
