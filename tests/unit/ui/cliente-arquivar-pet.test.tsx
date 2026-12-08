// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ToastProvider } from '@/ui/components'
import { AcoesDoPet } from '@/app/app/[slug]/(area)/pets/[petId]/AcoesDoPet'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/app/app/[slug]/(area)/pets/actions', () => ({ arquivarPet: vi.fn() }))

function abrir(horarios: number) {
  render(
    <ToastProvider>
      <AcoesDoPet slug="loja-a" petId="thor" name="Thor" horarios={horarios} />
    </ToastProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Arquivar pet' }))
  return screen.getByRole('dialog', { name: 'Arquivar Thor?', hidden: true })
}

test('sem horário marcado: só o aviso de que some do Agendar', () => {
  const dialogo = abrir(0)
  expect(within(dialogo).getByText('Ele some do Agendar; o histórico fica.')).toBeInTheDocument()
})

test('com horário marcado: avisa que ele continua marcado e onde cancelar', () => {
  expect(within(abrir(1)).getByText(/Thor tem 1 horário marcado, que continua marcado\. Para desmarcar, cancele em Horários\./)).toBeInTheDocument()
})

test('vários horários: plural', () => {
  expect(within(abrir(2)).getByText(/Thor tem 2 horários marcados, que continuam marcados\./)).toBeInTheDocument()
})
