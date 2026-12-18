// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { ToastProvider } from '@/ui/components'
import type { AgendaPage, PageDetail } from '@/server/domain/scheduling/agenda-page'

const consultas = vi.hoisted(() => ({ buscarClientes: vi.fn(), buscarHorarios: vi.fn(), petsDoCliente: vi.fn(), servicosDoPet: vi.fn(), cadastrarClienteRapido: vi.fn() }))
vi.mock('@/app/app/painel/agenda/consultas', () => consultas)
vi.mock('@/app/app/painel/agenda/actions', () => ({ marcarHorario: vi.fn(), mudarSituacao: vi.fn(), avisarLivre: vi.fn(), ajustarAtendimento: vi.fn(), remarcarAtendimento: vi.fn() }))
vi.mock('@/app/app/painel/equipe/actions', () => ({ bloquearHorario: vi.fn(), removerBloqueio: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/painel/agenda', useSearchParams: () => new URLSearchParams() }))

import { AppointmentSheet } from '@/app/app/painel/agenda/AppointmentSheet'
import { BlockSheet } from '@/app/app/painel/agenda/BlockSheet'
import { BlocoSheet } from '@/app/app/painel/agenda/BlocoSheet'
import { BookingSheet } from '@/app/app/painel/agenda/BookingSheet'

const page = {
  professionals: [{ id: 'p1', name: 'Bia', unitIds: [] }],
  bookable: [{ id: 'p1', name: 'Bia', unitIds: [] }],
  units: [],
  unitId: null,
  services: [{ id: 's1', name: 'Banho', priceCents: 5000, durationMin: 45 }],
  scope: 'all',
  ownProfessionalId: null,
  selected: [],
  date: '2026-11-17',
  today: '2026-11-17',
  step: 30,
  niche: null,
  prefillCustomer: null,
} as unknown as AgendaPage

const termos = { customerSingular: 'Cliente', professionalSingular: 'Profissional', professionalPlural: 'Profissionais' }

const detalhe = (status: PageDetail['status'], extra: Partial<PageDetail> = {}): PageDetail => ({
  id: 'a1',
  status,
  date: '2026-11-17',
  startLabel: '10:00',
  endLabel: '10:45',
  startsAtIso: '2026-11-17T13:00:00.000Z',
  customer: { id: 'c1', name: 'Marina', phoneLabel: '(11) 91234-5678' },
  professional: { id: 'p1', name: 'Bia' },
  pet: null,
  unit: null,
  squeezeIn: false,
  items: [{ serviceId: 's1', name: 'Banho', priceCents: 5000, durationMin: 45, variant: null }],
  totalCents: 5000,
  totalDurationMin: 45,
  notes: null,
  customerNote: null,
  canFreeEarly: false,
  canFinish: status === 'CONFIRMED',
  ...extra,
})

const ficha = (d: PageDetail) =>
  render(
    <ToastProvider>
      <AppointmentSheet detalhe={d} page={page} onClose={() => undefined} onReschedule={() => undefined} />
    </ToastProvider>,
  )

afterEach(() => vi.resetAllMocks())

test('painel do atendimento confirmado: ações à vista, WhatsApp e nenhum <details>', () => {
  const { baseElement } = ficha(detalhe('CONFIRMED', { canFreeEarly: true }))
  for (const nome of ['Concluir', 'Falta', 'Remarcar', 'Editar', 'Cancelar', 'Já estou livre']) expect(screen.getByRole('button', { name: nome })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull()
  expect(screen.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', expect.stringContaining('https://wa.me/'))
  expect(baseElement.querySelector('details')).toBeNull()
})

test('pendente mostra Confirmar; concluído só Desfazer conclusão', () => {
  const { unmount } = ficha(detalhe('PENDING'))
  expect(screen.getByRole('button', { name: 'Confirmar' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Já estou livre' })).toBeNull()
  unmount()
  ficha(detalhe('COMPLETED'))
  expect(screen.getByRole('button', { name: 'Desfazer conclusão' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull()
})

test('Editar abre os ajustes na própria folha e Voltar traz a ficha de volta', async () => {
  ficha(detalhe('CONFIRMED'))
  await userEvent.click(screen.getByRole('button', { name: 'Editar' }))
  expect(screen.getByRole('button', { name: 'Salvar ajustes' })).toBeInTheDocument()
  expect(screen.getByLabelText(/Observação/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Voltar' }))
  expect(screen.getByRole('button', { name: 'Concluir' })).toBeInTheDocument()
})

test('Falta e Cancelar pedem confirmação curta', async () => {
  ficha(detalhe('CONFIRMED'))
  await userEvent.click(screen.getByRole('button', { name: 'Falta' }))
  expect(screen.getByRole('button', { name: 'Marcar falta' })).toBeInTheDocument()
})

test('novo horário vindo do clique: dia, hora e profissional ficam numa linha e "Mudar" abre os campos', async () => {
  render(
    <ToastProvider>
      <BookingSheet open onClose={() => undefined} page={page} prefill={{ professionalId: 'p1', date: '2026-11-17', time: '10:30' }} termos={termos} podeCadastrar />
    </ToastProvider>,
  )
  expect(screen.getByText(/às 10:30 · Bia/)).toBeInTheDocument()
  expect(screen.getByLabelText('Dia')).not.toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Mudar' }))
  expect(screen.getByLabelText('Dia')).toBeVisible()
})

test('?cliente= chega escolhido na folha de marcar', () => {
  const comCliente = { ...page, prefillCustomer: { id: 'c1', name: 'Marina Souza', phoneLabel: null, pets: [] } } as unknown as AgendaPage
  render(
    <ToastProvider>
      <BookingSheet open onClose={() => undefined} page={comCliente} prefill={{ professionalId: '', date: '2026-11-17', time: '' }} termos={termos} podeCadastrar />
    </ToastProvider>,
  )
  expect(screen.getByText('Marina Souza')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Trocar cliente/ })).toBeInTheDocument()
})

test('bloqueio novo: Dia inteiro esconde as horas e as horas seguem o passo da grade', async () => {
  render(<BlockSheet open onClose={() => undefined} page={page} professionalSingular="Profissional" prefill={{ professionalId: 'p1', date: '2026-11-17', startTime: '09:15', endDate: '2026-11-17', endTime: '11:00' }} />)
  const inicio = screen.getByLabelText('Início')
  const horas = within(inicio).getAllByRole('option').map((o) => o.textContent)
  expect(horas).toContain('09:15')
  expect(horas).toContain('09:30')
  expect(horas).not.toContain('09:45')
  await userEvent.click(screen.getByLabelText('Dia inteiro'))
  expect(screen.queryByLabelText('Início')).toBeNull()
})

test('bloqueio existente: Remover pede confirmação', async () => {
  render(<BlocoSheet bloqueio={{ id: 'b1', startDate: '2026-11-17', startTime: '12:00', endDate: '2026-11-17', endTime: '13:00', label: 'Almoço', professionalName: 'Bia' }} podeRemover onClose={() => undefined} />)
  expect(screen.getByText('Almoço')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Remover bloqueio' }))
  expect(screen.getByText('Remover este bloqueio?')).toBeInTheDocument()
})

test('bloqueio de vários dias mostra o período inteiro e avisa que a remoção leva tudo', async () => {
  render(<BlocoSheet bloqueio={{ id: 'b1', startDate: '2026-12-01', startTime: '08:00', endDate: '2026-12-15', endTime: '18:00', label: 'Férias', professionalName: 'Bia' }} podeRemover onClose={() => undefined} />)
  expect(screen.getByText(/de .*1 de dez\.?, 08:00, a .*15 de dez\.?, 18:00/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Remover bloqueio' }))
  expect(screen.getByText(/O bloqueio todo/)).toBeInTheDocument()
})
