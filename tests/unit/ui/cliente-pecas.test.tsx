// @vitest-environment jsdom
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { Celebration, ChoiceCard, EmptyIllustration, ProgressBar, SlotCalendar, SlotGrid, SpeciesIllustration, StepStage } from '@/ui/components'

describe('ChoiceCard', () => {
  test('é radio nativo, marca ao escolher e devolve valor e estado', () => {
    const onChange = vi.fn()
    const { rerender } = render(<ChoiceCard type="radio" name="porte" value="M" checked={false} onChange={onChange} title="Médio" detail="10 a 25 kg" />)
    const radio = screen.getByRole('radio', { name: /Médio/ })
    expect(radio).toHaveAttribute('type', 'radio')
    expect(radio).not.toBeChecked()
    fireEvent.click(radio)
    expect(onChange).toHaveBeenCalledWith('M', true)
    rerender(<ChoiceCard type="radio" name="porte" value="M" checked onChange={onChange} title="Médio" detail="10 a 25 kg" />)
    expect(screen.getByRole('radio')).toBeChecked()
    expect(screen.getByText('Médio').closest('label')).toHaveClass('is-checked')
  })

  test('desabilitado mostra o motivo, ligado ao campo', () => {
    render(<ChoiceCard type="checkbox" name="s" value="x" checked={false} onChange={() => undefined} title="Tosa" disabled disabledReason="Só para o clube" />)
    const caixa = screen.getByRole('checkbox')
    expect(caixa).toBeDisabled()
    expect(screen.getByText('Só para o clube')).toBeInTheDocument()
    expect(caixa).toHaveAccessibleDescription('Só para o clube')
    expect(caixa).not.toBeChecked()
  })
})

const H = (date: string) => [{ iso: `${date}T12:00:00.000Z`, label: '09:00' }]
// 25/11/2026 é quarta: a grade começa em "Qua".
const DIAS = [
  { date: '2026-11-25', times: H('2026-11-25') },
  { date: '2026-11-26', times: [] },
  { date: '2026-11-27', times: H('2026-11-27') },
  { date: '2026-11-28', times: H('2026-11-28') },
  { date: '2026-11-29', times: [] },
  { date: '2026-11-30', times: [] },
  { date: '2026-12-01', times: [] },
  { date: '2026-12-02', times: H('2026-12-02') },
]

function DiasComEstado({ onNext }: { onNext?: () => void }) {
  const [v, setV] = useState<string | null>('2026-11-25')
  return <SlotCalendar days={DIAS} today="2026-11-25" value={v} onChange={setV} onNext={onNext} />
}

describe('SlotCalendar', () => {
  test('cabeçalho começa no dia da semana do primeiro dia e mostra o período', () => {
    const { container } = render(<DiasComEstado />)
    expect([...container.querySelectorAll('.af-cal__week span')].map((e) => e.textContent)).toEqual(['Qua', 'Qui', 'Sex', 'Sáb', 'Dom', 'Seg', 'Ter'])
    expect(screen.getByText('Nov. e dez. de 2026')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'quarta-feira, 25 de novembro, hoje' })).toHaveAttribute('aria-checked', 'true')
  })

  test('dia sem horário não se escolhe', () => {
    const onChange = vi.fn()
    render(<SlotCalendar days={DIAS} today="2026-11-25" value={null} onChange={onChange} />)
    const off = screen.getByRole('radio', { name: 'quinta-feira, 26 de novembro, sem horário' })
    expect(off).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(off)
    expect(onChange).not.toHaveBeenCalled()
  })

  test('setas: direita pula o dia sem horário; baixo anda uma semana', () => {
    render(<DiasComEstado />)
    const hoje = screen.getByRole('radio', { name: /25 de novembro/ })
    fireEvent.keyDown(hoje, { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: /27 de novembro/ })).toHaveAttribute('aria-checked', 'true')
    fireEvent.keyDown(screen.getByRole('radio', { name: /27 de novembro/ }), { key: 'ArrowLeft' })
    expect(hoje).toHaveAttribute('aria-checked', 'true')
    fireEvent.keyDown(hoje, { key: 'ArrowDown' })
    expect(screen.getByRole('radio', { name: /2 de dezembro/ })).toHaveAttribute('aria-checked', 'true')
  })

  test('próximas semanas: desligado sem onNext, chama quando há', () => {
    const { unmount } = render(<DiasComEstado />)
    expect(screen.getByRole('button', { name: 'Próximas semanas' })).toBeDisabled()
    unmount()
    const onNext = vi.fn()
    render(<DiasComEstado onNext={onNext} />)
    fireEvent.click(screen.getByRole('button', { name: 'Próximas semanas' }))
    expect(onNext).toHaveBeenCalled()
  })
})

describe('SlotGrid', () => {
  const horarios = [
    { iso: '2026-11-25T12:00:00.000Z', label: '09:00' },
    { iso: '2026-11-25T17:30:00.000Z', label: '14:30' },
  ]

  test('título com o dia e escolha devolve o instante exato', () => {
    const onChange = vi.fn()
    const { rerender } = render(<SlotGrid date="2026-12-08" times={horarios} value={null} onChange={onChange} />)
    expect(screen.getByRole('heading', { name: 'Horários disponíveis no dia 08 de dezembro' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '14:30' }))
    expect(onChange).toHaveBeenCalledWith('2026-11-25T17:30:00.000Z')
    rerender(<SlotGrid date="2026-12-08" times={horarios} value="2026-11-25T17:30:00.000Z" onChange={onChange} />)
    expect(screen.getByRole('button', { name: '14:30' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '09:00' })).toHaveAttribute('aria-pressed', 'false')
  })
})

test('ProgressBar anuncia "3 de 8"', () => {
  render(<ProgressBar value={3} max={8} label="Andamento do cadastro" />)
  const barra = screen.getByRole('progressbar', { name: 'Andamento do cadastro' })
  expect(barra).toHaveAttribute('aria-valuenow', '3')
  expect(barra).toHaveAttribute('aria-valuemax', '8')
  expect(barra).toHaveAttribute('aria-valuetext', '3 de 8')
  expect(screen.getByText('3 de 8')).toBeInTheDocument()
})

test('StepStage põe o foco no título da etapa nova, e não na primeira', () => {
  const Etapa = ({ k }: { k: string }) => (
    <StepStage stepKey={k} direction={1}>
      <h2 tabIndex={-1}>Pergunta {k}</h2>
      <button type="button">Seguir</button>
    </StepStage>
  )
  const { rerender } = render(<Etapa k="1" />)
  expect(document.activeElement).toBe(document.body)
  rerender(<Etapa k="2" />)
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Pergunta 2' }))
})

test('Celebration e as ilustrações são aria-hidden', () => {
  const { container } = render(
    <>
      <Celebration play />
      <SpeciesIllustration species="DOG" />
      <SpeciesIllustration species="CAT" />
      {(['horarios', 'pets', 'premios', 'carrinho', 'pedidos', 'loja-fechada'] as const).map((n) => (
        <EmptyIllustration key={n} name={n} />
      ))}
    </>,
  )
  expect(container.querySelector('.af-cl-celebration')).toHaveAttribute('aria-hidden', 'true')
  const svgs = container.querySelectorAll('svg')
  expect(svgs).toHaveLength(9)
  svgs.forEach((s) => expect(s).toHaveAttribute('aria-hidden', 'true'))
  expect(container.querySelectorAll('.af-cl-celebration__bubble')).toHaveLength(8)
})
