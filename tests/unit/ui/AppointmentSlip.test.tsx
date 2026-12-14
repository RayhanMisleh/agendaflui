// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import type { PageSlip } from '@/server/domain/scheduling/agenda-page'
import { AppointmentSlip } from '@/ui/components'

const base: PageSlip = {
  id: 'a1',
  professionalId: 'p1',
  colorIndex: 2,
  status: 'CONFIRMED',
  customerName: 'Marina',
  petName: 'Thor',
  squeezeIn: false,
  services: 'Banho',
  startLabel: '14:00',
  endLabel: '15:00',
  box: { id: 'a1', topMin: 120, heightMin: 60, lane: 1, lanes: 3 },
  attention: false,
  draggable: false,
}

test('cartão com pet mostra o pet como nome e o cliente junto do horário completo', () => {
  render(<AppointmentSlip slip={base} onOpen={() => {}} />)
  expect(screen.getByRole('button')).toHaveAccessibleName('14:00, Thor, Banho, Confirmado')
  expect(screen.getByText('Thor')).toBeInTheDocument()
  expect(screen.getByText('14:00 – 15:00 · Marina')).toBeInTheDocument()
  expect(screen.queryByText('Encaixe')).not.toBeInTheDocument()
})

test('a posição vai em variáveis: minutos desde o começo, duração e a faixa entre as vizinhas', () => {
  render(<AppointmentSlip slip={base} onOpen={() => {}} />)
  const s = screen.getByRole('button').style
  expect([s.getPropertyValue('--m'), s.getPropertyValue('--len'), s.getPropertyValue('--lane'), s.getPropertyValue('--lanes')]).toEqual(['120', '60', '1', '3'])
})

test('a cor é a da situação, ou a do profissional quando vários dividem a grade', () => {
  const { rerender } = render(<AppointmentSlip slip={{ ...base, status: 'COMPLETED' }} onOpen={() => {}} />)
  expect(screen.getByRole('button').style.getPropertyValue('--ec')).toBe('var(--success)')
  rerender(<AppointmentSlip slip={base} onOpen={() => {}} byProfessional />)
  expect(screen.getByRole('button').style.getPropertyValue('--ec')).toBe('var(--af-pc-2)')
})

test('encaixe mostra "Encaixe" e o nome acessível termina com ", encaixe"', () => {
  render(<AppointmentSlip slip={{ ...base, squeezeIn: true }} onOpen={() => {}} />)
  const b = screen.getByRole('button')
  expect(b.getAttribute('aria-label')?.endsWith(', encaixe')).toBe(true)
  expect(b).toHaveClass('af-ev--squeeze')
  expect(screen.getByText('Encaixe')).toBeInTheDocument()
})

test('sem pet o cartão segue com o cliente', () => {
  render(<AppointmentSlip slip={{ ...base, petName: null }} onOpen={() => {}} />)
  expect(screen.getByRole('button')).toHaveAccessibleName('14:00, Marina, Banho, Confirmado')
})

test('cancelado fica atrás e a situação aparece em texto', () => {
  render(<AppointmentSlip slip={{ ...base, status: 'CANCELED' }} onOpen={() => {}} />)
  expect(screen.getByRole('button')).toHaveClass('af-ev--canceled')
  expect(screen.getByText('Cancelado')).toBeInTheDocument()
})
