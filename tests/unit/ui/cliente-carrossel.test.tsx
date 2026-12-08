// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Carrossel, type CarrosselItem } from '@/ui/components'

const itens: CarrosselItem[] = ['Banho', 'Tosa', 'Hidratação'].map((n) => ({ key: n, label: n, content: <a href={`/x/${n}`}>{n}</a> }))

function movimento(liberado: boolean) {
  window.matchMedia = vi.fn((q: string) => ({ matches: liberado && q.includes('no-preference'), media: q, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() }))
}

const pontoAtivo = () => screen.getAllByRole('button', { name: /^Ir para/ }).findIndex((b) => b.getAttribute('aria-current') === 'true')

beforeEach(() => movimento(false))
afterEach(() => vi.useRealTimers())

test('região "carrossel" com cada item rotulado "n de total"', () => {
  render(<Carrossel label="Novidades" variant="banner" items={itens} />)
  const r = screen.getByRole('region', { name: 'Novidades' })
  expect(r).toHaveAttribute('aria-roledescription', 'carrossel')
  const grupos = within(r).getAllByRole('group')
  expect(grupos.map((g) => g.getAttribute('aria-label'))).toEqual(['1 de 3: Banho', '2 de 3: Tosa', '3 de 3: Hidratação'])
  for (const g of grupos) expect(g).toHaveAttribute('aria-roledescription', 'item')
  expect(within(r).getByRole('button', { name: 'Anterior' })).toBeDisabled()
  expect(within(r).getByRole('button', { name: 'Próximo' })).toBeInTheDocument()
})

test('pontos levam a cada item e marcam o atual; setas do teclado andam um item', () => {
  render(<Carrossel label="Novidades" variant="banner" items={itens} dots />)
  expect(pontoAtivo()).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: 'Ir para 3 de 3: Hidratação' }))
  expect(pontoAtivo()).toBe(2)
  fireEvent.keyDown(screen.getByRole('link', { name: 'Tosa' }), { key: 'ArrowLeft' })
  expect(pontoAtivo()).toBe(1)
  fireEvent.keyDown(screen.getByRole('link', { name: 'Tosa' }), { key: 'ArrowLeft' })
  fireEvent.keyDown(screen.getByRole('link', { name: 'Tosa' }), { key: 'ArrowLeft' })
  expect(pontoAtivo()).toBe(0)
})

test('um item só: sem pontos e sem setas', () => {
  render(<Carrossel label="Novidades" variant="banner" items={itens.slice(0, 1)} dots />)
  expect(screen.queryByRole('button')).toBeNull()
})

test('avanço sozinho só sem pedido de menos movimento', () => {
  vi.useFakeTimers()
  const a = render(<Carrossel label="Novidades" variant="banner" items={itens} dots autoplay={5000} />)
  act(() => void vi.advanceTimersByTime(11000))
  expect(pontoAtivo()).toBe(0)
  a.unmount()
  movimento(true)
  render(<Carrossel label="Novidades" variant="banner" items={itens} dots autoplay={5000} />)
  act(() => void vi.advanceTimersByTime(5000))
  expect(pontoAtivo()).toBe(1)
  act(() => void vi.advanceTimersByTime(5000))
  expect(pontoAtivo()).toBe(2)
  act(() => void vi.advanceTimersByTime(5000))
  expect(pontoAtivo()).toBe(0)
})

test('o mouse em cima e o foco dentro pausam; tocar para de vez', () => {
  movimento(true)
  vi.useFakeTimers()
  render(<Carrossel label="Novidades" variant="banner" items={itens} dots autoplay={5000} />)
  const r = screen.getByRole('region', { name: 'Novidades' })
  fireEvent.pointerEnter(r)
  act(() => void vi.advanceTimersByTime(12000))
  expect(pontoAtivo()).toBe(0)
  fireEvent.pointerLeave(r)
  act(() => void vi.advanceTimersByTime(5000))
  expect(pontoAtivo()).toBe(1)
  fireEvent.focus(screen.getByRole('link', { name: 'Tosa' }))
  act(() => void vi.advanceTimersByTime(12000))
  expect(pontoAtivo()).toBe(1)
  fireEvent.blur(screen.getByRole('link', { name: 'Tosa' }))
  fireEvent.pointerDown(r.querySelector('.af-cl-carousel__track') as HTMLElement)
  act(() => void vi.advanceTimersByTime(20000))
  expect(pontoAtivo()).toBe(1)
})

test('aba oculta pausa', () => {
  movimento(true)
  vi.useFakeTimers()
  render(<Carrossel label="Novidades" variant="banner" items={itens} dots autoplay={5000} />)
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  act(() => void vi.advanceTimersByTime(15000))
  expect(pontoAtivo()).toBe(0)
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  act(() => void vi.advanceTimersByTime(5000))
  expect(pontoAtivo()).toBe(1)
})
