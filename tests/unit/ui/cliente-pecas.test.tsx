// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { Celebration, ChoiceCard, EmptyIllustration, ProgressBar, SpeciesIllustration, StepStage } from '@/ui/components'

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
