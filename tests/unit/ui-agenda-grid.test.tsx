// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgendaGrid } from '@/ui/components'
import type { GridColumn } from '@/ui/components'
import { slip } from './agenda-fixtures'

const coluna = (key: string, extra: Partial<GridColumn> = {}): GridColumn => ({
  key,
  date: '2026-11-17',
  professionalId: key,
  title: key === 'ana' ? 'Ana' : 'Caio',
  subtitle: '',
  avatarUrl: null,
  colorIndex: 0,
  isToday: false,
  closed: false,
  inactive: false,
  working: [{ startMin: 540, endMin: 1020 }],
  slips: [],
  blocks: [],
  ...extra,
})

const COLUNAS: GridColumn[] = [
  coluna('ana', {
    slips: [
      slip('s1', 'ana', 360),
      slip('s2', 'ana', 450, { status: 'PENDING', customerName: 'Mel', services: 'Tosa + Banho', startLabel: '15:30', endLabel: '16:30', attention: true }),
    ],
    blocks: [{ id: 'b1', professionalId: 'ana', startLabel: '12:00', endLabel: '13:00', real: { startDate: '2026-11-17', startTime: '12:00', endDate: '2026-11-17', endTime: '13:00' }, topMin: 240, heightMin: 60, label: 'Almoço' }],
  }),
  coluna('caio', { slips: [slip('s3', 'caio', 390, { status: 'COMPLETED', customerName: 'Bidu', services: 'Tosa', startLabel: '14:30', endLabel: '15:00', box: { id: 's3', topMin: 390, heightMin: 30, lane: 0, lanes: 1 } })] }),
]

const HORAS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map((h) => ({ min: h * 60, label: `${String(h).padStart(2, '0')}:00` }))

function montar(extra: Partial<React.ComponentProps<typeof AgendaGrid>> = {}) {
  const fns = { onOpenSlip: vi.fn(), onOpenBlock: vi.fn(), onEmptyClick: vi.fn(), onSelectRange: vi.fn(), onHeaderClick: vi.fn(), onBlockDay: vi.fn() }
  render(<AgendaGrid columns={COLUNAS} view="dia" startMin={480} endMin={1080} hours={HORAS} nowMin={null} step={30} byProfessional={false} canCross canSelect label="Agenda" scrollKey="a" marker={null} {...fns} {...extra} />)
  return fns
}

/** O jsdom não tem layout: cada coluna ocupa 600 minutos em 600 px (1 px por minuto), a partir de y = 100. */
function medir() {
  for (const [i, corpo] of Array.from(document.querySelectorAll<HTMLElement>('.af-grid__body')).entries()) {
    corpo.getBoundingClientRect = () => ({ left: 100 + i * 200, right: 300 + i * 200, top: 100, bottom: 700, width: 200, height: 600, x: 100 + i * 200, y: 100, toJSON: () => ({}) })
  }
}

test('cada cartão é um botão com nome acessível: hora, pet ou cliente, serviços e situação', () => {
  montar()
  expect(screen.getByRole('button', { name: '14:00, Cliente s1, Banho, Confirmado' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '15:30, Mel, Tosa + Banho, Aguardando confirmação' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '14:30, Bidu, Tosa, Concluído' })).toBeInTheDocument()
})

test('tocar no cartão abre a ficha; no bloqueio abre o bloqueio', async () => {
  const { onOpenSlip, onOpenBlock, onEmptyClick } = montar()
  await userEvent.click(screen.getByRole('button', { name: '14:00, Cliente s1, Banho, Confirmado' }))
  expect(onOpenSlip).toHaveBeenCalledWith('s1')
  await userEvent.click(screen.getByRole('button', { name: 'Bloqueio, 12:00 às 13:00: Almoço' }))
  expect(onOpenBlock).toHaveBeenCalledWith('b1', expect.objectContaining({ key: 'ana' }))
  expect(onEmptyClick).not.toHaveBeenCalled()
})

test('o teclado percorre os cartões na ordem da coluna e Enter abre', async () => {
  const { onOpenSlip } = montar()
  const ordem: string[] = []
  await userEvent.tab()
  for (let i = 0; i < 9; i++) {
    const ativo = document.activeElement
    if (ativo instanceof HTMLElement && ativo.dataset.slip) ordem.push(ativo.dataset.slip)
    await userEvent.tab()
  }
  expect(ordem).toEqual(['s1', 's2', 's3'])
  screen.getByRole('button', { name: '14:00, Cliente s1, Banho, Confirmado' }).focus()
  await userEvent.keyboard('{Enter}')
  expect(onOpenSlip).toHaveBeenCalledWith('s1')
})

test('clique na área vazia chama o menu com o minuto arredondado para baixo ao passo da conta', () => {
  const { onEmptyClick } = montar()
  medir()
  // y = 100 + 137: 137 min depois das 08:00 = 10:17, e a vaga de 30 min começa às 10:00.
  fireEvent.click(document.querySelector('[data-col="caio"]')!, { clientX: 350, clientY: 237 })
  expect(onEmptyClick).toHaveBeenCalledWith({ column: expect.objectContaining({ key: 'caio' }), minute: 600, x: 350, y: 237 })
})

test('arrastar na área vazia com o mouse seleciona o intervalo no passo; um toque curto só clica', () => {
  const { onSelectRange, onEmptyClick } = montar()
  medir()
  const corpo = document.querySelector<HTMLElement>('[data-col="ana"]')!
  fireEvent.pointerDown(corpo, { pointerType: 'mouse', button: 0, clientX: 150, clientY: 100 + 130, pointerId: 1 })
  fireEvent.pointerMove(corpo, { pointerType: 'mouse', clientX: 150, clientY: 100 + 130 + 3, pointerId: 1 })
  expect(document.querySelector('.af-grid__selection')).toBeNull()
  fireEvent.pointerMove(corpo, { pointerType: 'mouse', clientX: 150, clientY: 100 + 215, pointerId: 1 })
  expect(document.querySelector('.af-grid__selection')).not.toBeNull()
  fireEvent.pointerUp(corpo, { pointerType: 'mouse', clientX: 150, clientY: 100 + 215, pointerId: 1 })
  // 130 min -> 10:10 desce para 10:00; 215 min -> 11:35 sobe para 12:00.
  expect(onSelectRange).toHaveBeenCalledWith({ column: expect.objectContaining({ key: 'ana' }), startMin: 600, endMin: 720 })
  fireEvent.click(corpo, { clientX: 150, clientY: 315 })
  expect(onEmptyClick).not.toHaveBeenCalled()

  fireEvent.pointerDown(corpo, { pointerType: 'mouse', button: 0, clientX: 150, clientY: 200, pointerId: 2 })
  fireEvent.pointerUp(corpo, { pointerType: 'mouse', clientX: 150, clientY: 201, pointerId: 2 })
  fireEvent.click(corpo, { clientX: 150, clientY: 201 })
  expect(onSelectRange).toHaveBeenCalledTimes(1)
  expect(onEmptyClick).toHaveBeenCalledTimes(1)
})

test('no toque não há seleção por arrasto; sem permissão de bloquear também não', () => {
  const { onSelectRange } = montar({ canSelect: false })
  medir()
  const corpo = document.querySelector<HTMLElement>('[data-col="ana"]')!
  fireEvent.pointerDown(corpo, { pointerType: 'mouse', button: 0, clientX: 150, clientY: 130, pointerId: 1 })
  fireEvent.pointerMove(corpo, { pointerType: 'mouse', clientX: 150, clientY: 300, pointerId: 1 })
  fireEvent.pointerUp(corpo, { pointerType: 'mouse', clientX: 150, clientY: 300, pointerId: 1 })
  expect(onSelectRange).not.toHaveBeenCalled()
})

test('o cartão que pede atenção ganha a marca; a cor segue a situação, ou o profissional quando há vários', () => {
  const { unmount } = render(<AgendaGrid columns={COLUNAS} view="dia" startMin={480} endMin={1080} hours={HORAS} nowMin={null} step={30} byProfessional={false} canCross canSelect label="a" scrollKey="a" marker={null} onOpenSlip={() => {}} onOpenBlock={() => {}} onEmptyClick={() => {}} onSelectRange={() => {}} onHeaderClick={() => {}} />)
  expect(screen.getByRole('button', { name: /Mel/ })).toHaveClass('af-ev--attention')
  expect(screen.getByRole('button', { name: /Cliente s1/ })).not.toHaveClass('af-ev--attention')
  expect(screen.getByRole('button', { name: /Cliente s1/ }).style.getPropertyValue('--ec')).toBe('var(--brand)')
  expect(screen.getByRole('button', { name: /Mel/ }).style.getPropertyValue('--ec')).toBe('var(--accent)')
  unmount()
  montar({ byProfessional: true })
  expect(screen.getByRole('button', { name: /Mel/ }).style.getPropertyValue('--ec')).toBe('var(--af-pc-0)')
})

test('cabeçalho do dia traz o profissional e o botão de bloquear o dia', async () => {
  const { onBlockDay } = montar()
  await userEvent.click(screen.getByRole('button', { name: 'Bloquear o dia de Caio' }))
  expect(onBlockDay).toHaveBeenCalledWith(expect.objectContaining({ key: 'caio' }))
})

test('cabeçalho da semana mostra o dia e o número e abre o dia', async () => {
  const semana = [coluna('2026-11-16', { title: 'Seg', subtitle: '16', professionalId: null, isToday: true }), coluna('2026-11-17', { title: 'Ter', subtitle: '17', professionalId: null, closed: true })]
  const onHeaderClick = vi.fn()
  montar({ columns: semana, view: 'semana', onHeaderClick })
  const hoje = screen.getByRole('button', { name: 'Abrir Seg 16' })
  expect(hoje).toHaveClass('af-grid__head--today')
  expect(within(screen.getByRole('button', { name: 'Abrir Ter 17' })).getByText('Sem expediente')).toBeInTheDocument()
  await userEvent.click(hoje)
  expect(onHeaderClick).toHaveBeenCalledWith(expect.objectContaining({ key: '2026-11-16' }))
})

test('fora do expediente e coluna sem expediente ficam hachurados', () => {
  montar({ columns: [coluna('ana', { working: [{ startMin: 540, endMin: 1020 }] }), coluna('caio', { closed: true })] })
  const ana = document.querySelector('[data-col="ana"]')!
  // das 08:00 às 09:00 e das 17:00 às 18:00
  expect(Array.from(ana.querySelectorAll<HTMLElement>('.af-grid__off')).map((e) => [e.style.getPropertyValue('--m'), e.style.getPropertyValue('--len')])).toEqual([['0', '60'], ['540', '60']])
  expect(document.querySelectorAll('[data-col="caio"] .af-grid__off')).toHaveLength(1)
})

test('linha do agora só aparece na coluna de hoje e com minuto de agora', () => {
  const { unmount } = render(<AgendaGrid columns={[coluna('ana', { isToday: true }), coluna('caio')]} view="dia" startMin={480} endMin={1080} hours={HORAS} nowMin={600} step={30} byProfessional={false} canCross canSelect label="a" scrollKey="a" marker={null} onOpenSlip={() => {}} onOpenBlock={() => {}} onEmptyClick={() => {}} onSelectRange={() => {}} onHeaderClick={() => {}} />)
  expect(document.querySelectorAll('.af-grid__now')).toHaveLength(1)
  expect(document.querySelector('[data-col="ana"] .af-grid__now')).not.toBeNull()
  unmount()
  montar()
  expect(document.querySelector('.af-grid__now')).toBeNull()
})

test('as horas ficam na margem e a vaga do menu aberto é marcada', () => {
  montar({ marker: { colKey: 'ana', startMin: 600 } })
  expect(screen.getAllByText('14:00').length).toBeGreaterThan(0)
  expect(document.querySelector('[data-col="ana"] .af-grid__marker')).not.toBeNull()
})
