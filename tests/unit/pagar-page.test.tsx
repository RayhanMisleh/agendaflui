// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { PublicPage, PublicPayment } from '@/server/domain/platform/billing/public-page'

const acoes = vi.hoisted(() => ({
  jaPaguei: vi.fn(),
  recarregar: vi.fn(),
  verMes: vi.fn(),
  revelouPagamento: vi.fn(async () => undefined),
}))
vi.mock('@/app/app/pagar/[token]/actions', () => acoes)

import { PaginaPagamento } from '@/app/app/pagar/[token]/PaginaPagamento'

const TOKEN = 'a'.repeat(32)

function mes(o: Partial<PublicPayment> = {}): PublicPayment {
  return {
    paymentId: 'p1',
    yearly: false,
    month: 'dez/2026',
    valueCents: 9900,
    dueDate: '2026-12-10',
    daysOverdue: 0,
    fineInterestText: '',
    hasPix: true,
    hasBoleto: false,
    hasCard: false,
    cardUrl: null,
    pixPayload: '00020126pix-copia-e-cola',
    pixQrSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    identificationField: null,
    bankSlipUrl: null,
    unavailable: false,
    ...o,
  }
}
const pagar = (main: PublicPayment, others: PublicPayment[] = []): PublicPage => ({ state: 'pagar', businessName: 'Pet Feliz', ownerFirstName: 'Maria', main, others, trial: null })
const pago: PublicPage = { state: 'pago', businessName: 'Pet Feliz', valueCents: 9900, paidDay: '2026-12-07' }

function visibilidade(estado: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.clearAllMocks()
  acoes.jaPaguei.mockResolvedValue({ limited: false, page: pagar(mes()) })
})

describe('estado pagar', () => {
  test('mostra loja, primeiro nome, valor e vencimento; o PIX só aparece depois do clique', () => {
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes())} />)
    expect(screen.getByText('Olá, Maria.')).toBeTruthy()
    expect(screen.getByText('Pet Feliz')).toBeTruthy()
    expect(screen.getByText('Mensalidade de dez/2026')).toBeTruthy()
    expect(screen.getByTestId('valor').textContent).toMatch(/99,00/)
    expect(screen.getByText('Vence em 10/12/2026')).toBeTruthy()
    expect(screen.queryByTestId('pix-codigo')).toBeNull()
    expect(acoes.revelouPagamento).not.toHaveBeenCalled()
  })

  test('revelar o PIX mostra o código e o QR e registra a visualização uma vez só', () => {
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes())} />)
    fireEvent.click(screen.getByRole('button', { name: /Pagar com PIX/ }))
    expect(screen.getByTestId('pix-codigo').textContent).toBe('00020126pix-copia-e-cola')
    const qr = screen.getByAltText('QR Code do PIX') as HTMLImageElement
    expect(qr.src.startsWith('data:image/svg+xml')).toBe(true)
    expect(acoes.revelouPagamento).toHaveBeenCalledTimes(1)
    expect(acoes.revelouPagamento).toHaveBeenCalledWith(TOKEN, 'p1')
  })

  test('boleto: linha digitável e link do PDF só depois do clique, e o clique registra', () => {
    const p = mes({ hasPix: false, hasBoleto: true, pixPayload: null, pixQrSvg: null, identificationField: '00190.00009 01234', bankSlipUrl: 'https://asaas.fake/b/1' })
    render(<PaginaPagamento token={TOKEN} inicial={pagar(p)} />)
    expect(screen.queryByTestId('boleto-linha')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Pagar com boleto/ }))
    expect(screen.getByTestId('boleto-linha').textContent).toBe('00190.00009 01234')
    const link = screen.getByRole('link', { name: /boleto em PDF/ })
    expect(link.getAttribute('href')).toBe('https://asaas.fake/b/1')
    expect(link.getAttribute('rel')).toContain('noopener')
    expect(acoes.revelouPagamento).toHaveBeenCalledTimes(1)
  })

  test('vencida: dias de atraso e texto de multa e juros', () => {
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes({ daysOverdue: 3, fineInterestText: 'Após o vencimento: multa de 2%.' }))} />)
    expect(screen.getByText(/vencida há 3 dias/)).toBeTruthy()
    expect(screen.getByText('Após o vencimento: multa de 2%.')).toBeTruthy()
  })

  test('Asaas fora do ar: pede para tentar de novo no lugar do código e recarrega', async () => {
    acoes.recarregar.mockResolvedValue({ limited: false, page: pagar(mes()) })
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes({ unavailable: true, pixPayload: null, pixQrSvg: null }))} />)
    fireEvent.click(screen.getByRole('button', { name: /Pagar com PIX/ }))
    expect(screen.getByText('Tente de novo em instantes.')).toBeTruthy()
    expect(screen.queryByTestId('pix-codigo')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    await waitFor(() => expect(acoes.recarregar).toHaveBeenCalledWith(TOKEN, 'p1'))
  })

  test('lista os outros meses em aberto', () => {
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes(), [mes({ paymentId: 'p2', month: 'jan/2027', dueDate: '2027-01-10', valueCents: 12000 })])} />)
    expect(screen.getByText('Outras mensalidades em aberto')).toBeTruthy()
    expect(screen.getByText('jan/2027')).toBeTruthy()
    expect(screen.getByText('vence em 10/01/2027')).toBeTruthy()
  })

  test('nunca desenha o QR como HTML', () => {
    const { container } = render(<PaginaPagamento token={TOKEN} inicial={pagar(mes({ pixQrSvg: '<svg><script>alert(1)</script></svg>' }))} />)
    fireEvent.click(screen.getByRole('button', { name: /Pagar com PIX/ }))
    expect(container.querySelector('script')).toBeNull()
    expect(container.innerHTML).not.toContain('<script')
  })
})

describe('conferência', () => {
  test('"Já paguei" confere e mostra o pagamento recebido', async () => {
    acoes.jaPaguei.mockResolvedValue({ limited: false, page: pago })
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes())} />)
    fireEvent.click(screen.getByRole('button', { name: 'Já paguei' }))
    await waitFor(() => expect(screen.getByText('Pagamento recebido')).toBeTruthy())
    expect(screen.getByText(/07\/12\/2026/)).toBeTruthy()
  })

  test('"Já paguei" e "Tentar de novo" levam o mês em destaque; ao voltar para a aba também', async () => {
    acoes.recarregar.mockResolvedValue({ limited: false, page: pagar(mes({ paymentId: 'p7' })) })
    acoes.jaPaguei.mockResolvedValue({ limited: false, page: pagar(mes({ paymentId: 'p7' })) })
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes({ paymentId: 'p7', unavailable: true, pixPayload: null, pixQrSvg: null }))} />)
    fireEvent.click(screen.getByRole('button', { name: /Pagar com PIX/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    await waitFor(() => expect(acoes.recarregar).toHaveBeenCalledWith(TOKEN, 'p7'))
    fireEvent.click(await screen.findByRole('button', { name: 'Já paguei' }))
    await waitFor(() => expect(acoes.jaPaguei).toHaveBeenCalledWith(TOKEN, 'p7'))
  })

  test('pagou o mês em destaque e o próximo assume: avisa o recebimento, não "ainda não vimos"', async () => {
    acoes.jaPaguei.mockResolvedValue({ limited: false, page: pagar(mes({ paymentId: 'p2', month: 'jan/2027', dueDate: '2027-01-10' })) })
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes(), [mes({ paymentId: 'p2', month: 'jan/2027', dueDate: '2027-01-10' })])} />)
    fireEvent.click(screen.getByRole('button', { name: 'Já paguei' }))
    await waitFor(() => expect(screen.getByText('Recebemos o pagamento de dez/2026.')).toBeTruthy())
    expect(screen.queryByText(/Ainda não vimos/)).toBeNull()
    expect(screen.getByText('Mensalidade de jan/2027')).toBeTruthy()
  })

  test('PIX desejado sem código (sem erro): mostra o aviso e "Tentar de novo"', () => {
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes({ pixPayload: null, pixQrSvg: null }))} />)
    expect(screen.getByText('Não conseguimos gerar o código agora.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy()
  })

  test('"Já paguei" sem pagamento ainda avisa; no limite pede para aguardar', async () => {
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes())} />)
    fireEvent.click(screen.getByRole('button', { name: 'Já paguei' }))
    await waitFor(() => expect(screen.getByText(/Ainda não vimos o pagamento/)).toBeTruthy())
    acoes.jaPaguei.mockResolvedValue({ limited: true })
    fireEvent.click(screen.getByRole('button', { name: 'Já paguei' }))
    await waitFor(() => expect(screen.getByText(/Aguarde alguns segundos/)).toBeTruthy())
  })

  test('conferência automática ao voltar: limitada não mostra nada; recente (< 20 s) nem chama', async () => {
    vi.useFakeTimers()
    try {
      acoes.jaPaguei.mockResolvedValue({ limited: true })
      render(<PaginaPagamento token={TOKEN} inicial={pagar(mes())} />)
      await act(async () => {
        visibilidade('visible')
      })
      expect(acoes.jaPaguei).toHaveBeenCalledWith(TOKEN, 'p1')
      expect(screen.queryByText(/Aguarde/)).toBeNull()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
        visibilidade('visible')
      })
      expect(acoes.jaPaguei).toHaveBeenCalledTimes(1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000)
        visibilidade('visible')
      })
      expect(acoes.jaPaguei).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  test('ao voltar para a aba confere uma vez; ficar escondida não confere; sem consulta de tempos em tempos', async () => {
    vi.useFakeTimers()
    try {
      acoes.jaPaguei.mockResolvedValue({ limited: false, page: pago })
      render(<PaginaPagamento token={TOKEN} inicial={pagar(mes())} />)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000)
      })
      expect(acoes.jaPaguei).not.toHaveBeenCalled()
      act(() => visibilidade('hidden'))
      expect(acoes.jaPaguei).not.toHaveBeenCalled()
      await act(async () => {
        visibilidade('visible')
      })
      expect(acoes.jaPaguei).toHaveBeenCalledTimes(1)
      expect(screen.getByText('Pagamento recebido')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('outros estados', () => {
  test('indisponível: mesma tela, sem dizer por quê', () => {
    render(<PaginaPagamento token="" inicial={{ state: 'indisponivel' }} />)
    expect(screen.getByText('Link indisponível')).toBeTruthy()
  })

  test('em dia: próxima mensalidade e o botão de pagar adiantado', async () => {
    acoes.verMes.mockResolvedValue({ limited: false, page: pagar(mes({ paymentId: 'p9' })) })
    render(<PaginaPagamento token={TOKEN} inicial={{ state: 'em_dia', businessName: 'Pet Feliz', nextDueDate: '2027-01-10', nextPaymentId: 'p9', trial: null }} />)
    expect(screen.getByText('Próxima mensalidade em 10/01/2027.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pagar a próxima agora' }))
    await waitFor(() => expect(acoes.verMes).toHaveBeenCalledWith(TOKEN, 'p9'))
    await waitFor(() => expect(screen.getByText('Mensalidade de dez/2026')).toBeTruthy())
  })

  test('em análise: sem botões de pagamento e com a conferência', async () => {
    acoes.jaPaguei.mockResolvedValue({ limited: false, page: pago })
    render(<PaginaPagamento token={TOKEN} inicial={{ state: 'em_analise', businessName: 'Pet Feliz', paymentId: 'p1', month: 'dez/2026', valueCents: 9900, yearly: false }} />)
    expect(screen.getByText('Pagamento em análise')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Pagar com/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Conferir de novo' }))
    await waitFor(() => expect(acoes.jaPaguei).toHaveBeenCalledWith(TOKEN, 'p1'))
    await waitFor(() => expect(screen.getByText('Pagamento recebido')).toBeTruthy())
  })

  test('só cartão sem fatura: avisa para tentar de novo em vez de ficar sem nada', () => {
    render(<PaginaPagamento token={TOKEN} inicial={pagar(mes({ hasPix: false, hasCard: false, cardUrl: null, pixPayload: null, pixQrSvg: null, unavailable: true }))} />)
    expect(screen.getByText('Tente de novo em instantes.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy()
  })

  test('em dia sem próxima: sem botão', () => {
    render(<PaginaPagamento token={TOKEN} inicial={{ state: 'em_dia', businessName: 'Pet Feliz', nextDueDate: null, nextPaymentId: null, trial: null }} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('limite da página: pede para tentar de novo', () => {
    render(<PaginaPagamento token={TOKEN} inicial={null} />)
    expect(screen.getByText('Muitos acessos agora')).toBeTruthy()
  })
})

test('em teste grátis: diz até quando e quando vence a primeira cobrança', () => {
  render(<PaginaPagamento token={TOKEN} inicial={{ state: 'em_dia', businessName: 'Pet Feliz', nextDueDate: '2027-01-11', nextPaymentId: 'p9', trial: { lastFreeDay: '2027-01-09', firstDueDate: '2027-01-11' } }} />)
  expect(screen.getByText('Teste grátis até 09/01/2027.')).toBeTruthy()
  expect(screen.getByText(/A primeira cobrança vence em 11\/01\/2027/)).toBeTruthy()
  expect(screen.getByText('Você não precisa pagar nada agora.')).toBeTruthy()
})
