// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ToastProvider } from '@/ui/components'
import type { AgendaPage, PageDetail, PageListDay } from '@/server/domain/scheduling/agenda-page'

const replace = vi.hoisted(() => vi.fn())
vi.mock('@/app/app/painel/agenda/consultas', () => ({ buscarClientes: vi.fn(), buscarHorarios: vi.fn(), petsDoCliente: vi.fn(), servicosDoPet: vi.fn(), cadastrarClienteRapido: vi.fn() }))
vi.mock('@/app/app/painel/agenda/actions', () => ({ marcarHorario: vi.fn(), mudarSituacao: vi.fn(), avisarLivre: vi.fn(), ajustarAtendimento: vi.fn(), remarcarAtendimento: vi.fn() }))
vi.mock('@/app/app/painel/equipe/actions', () => ({ bloquearHorario: vi.fn(), removerBloqueio: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace }), usePathname: () => '/painel/agenda', useSearchParams: () => new URLSearchParams() }))

import { AgendaPainel } from '@/app/app/painel/agenda/AgendaPainel'
import { AppointmentSheet } from '@/app/app/painel/agenda/AppointmentSheet'
import { QuickMenu } from '@/app/app/painel/agenda/QuickMenu'

const termos = { customerSingular: 'Cliente', professionalSingular: 'Profissional', professionalPlural: 'Profissionais' }

const detalhe = (id: string, status: PageDetail['status'], extra: Partial<PageDetail> = {}): PageDetail => ({
  id,
  status,
  date: '2026-11-17',
  startLabel: '10:00',
  endLabel: '10:45',
  startsAtIso: '2026-11-17T13:00:00.000Z',
  customer: { id: 'c1', name: `Cliente ${id}`, phoneLabel: '(92) 99999-0000' },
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
  canFinish: false,
  ...extra,
})

const item = (id: string, status: PageDetail['status'], canFinish = false) => ({
  id,
  professionalId: 'p1',
  professionalName: 'Bia',
  colorIndex: 0,
  status,
  startLabel: '10:00',
  endLabel: '10:45',
  durationMin: 45,
  customerName: `Cliente ${id}`,
  petName: null,
  squeezeIn: false,
  services: 'Banho',
  totalCents: 5000,
  unit: null,
  canFinish,
})

const dia = (itens: ReturnType<typeof item>[], blocks: PageListDay['blocks'] = []): PageListDay => ({ date: '2026-11-17', weekday: 'TUESDAY', isToday: true, items: itens, blocks })

const pagina = (extra: Partial<AgendaPage> = {}): AgendaPage => ({
  view: 'dia',
  listRange: 'dia',
  date: '2026-11-17',
  weekday: 'TUESDAY',
  today: '2026-11-17',
  weekStart: '2026-11-16',
  weekEnd: '2026-11-22',
  prevDate: '2026-11-16',
  nextDate: '2026-11-18',
  step: 30,
  scope: 'all',
  unlinked: false,
  ownProfessionalId: null,
  professionals: [
    { id: 'p1', name: 'Bia', avatarUrl: null, colorIndex: 0, unitIds: [] },
    { id: 'p2', name: 'Caio', avatarUrl: null, colorIndex: 1, unitIds: [] },
  ],
  bookable: [
    { id: 'p1', name: 'Bia', unitIds: [] },
    { id: 'p2', name: 'Caio', unitIds: [] },
  ],
  units: [],
  unitId: null,
  selected: [],
  showCanceled: false,
  closed: { closed: false, reason: null },
  strip: [{ date: '2026-11-17', weekday: 'TUESDAY', isToday: true, closed: false, count: 1 }],
  summary: { booked: 1, completed: 0, free: 12, blocks: 1 },
  grid: { startMin: 480, endMin: 1080, hours: [{ min: 480, label: '08:00' }], nowMin: null },
  columns: [],
  weekColumns: [],
  list: [],
  details: {},
  services: [{ id: 's1', name: 'Banho', priceCents: 5000, durationMin: 45 }],
  niche: null,
  prefillCustomer: null,
  ...extra,
})

function celular(desktop: boolean) {
  window.matchMedia = vi.fn((q: string) => ({ matches: desktop && q.includes('min-width'), media: q, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() })) as unknown as typeof window.matchMedia
}

const montar = (page: AgendaPage, props: Partial<React.ComponentProps<typeof AgendaPainel>> = {}) =>
  render(<AgendaPainel page={page} termos={termos} abrir={null} podeBloquear podeCadastrar {...props} />)

beforeEach(() => celular(true))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

test('no celular a semana vira a lista da semana; no computador é a grade', () => {
  const semana = pagina({ view: 'semana', weekColumns: [], list: [dia([item('a1', 'CONFIRMED')])] })
  celular(false)
  montar(semana)
  expect(screen.getByRole('region', { name: 'Lista da agenda' })).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Agenda da semana' })).toBeNull()
  cleanup()
  celular(true)
  montar(semana)
  expect(screen.getByRole('region', { name: 'Agenda da semana' })).toBeInTheDocument()
})

test('?ag= abre a ficha e fechar limpa a URL; sem o atendimento na página, só o dia abre', async () => {
  montar(pagina({ details: { a1: detalhe('a1', 'CONFIRMED') } }), { agendamento: 'a1' })
  expect(screen.getByText('Cliente a1', { selector: 'h2, h3, [role=dialog] *' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(replace).toHaveBeenCalledWith(expect.stringContaining('/painel/agenda?visao=dia'))
  cleanup()
  montar(pagina(), { agendamento: 'x9' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('?acao=bloquear sem permissão não abre a folha de bloquear', () => {
  montar(pagina(), { abrir: 'bloquear', podeBloquear: false })
  expect(screen.queryByRole('heading', { name: 'Bloquear horário' })).toBeNull()
})

test('menu rápido: no futuro oferece novo horário e bloquear; no passado só o novo horário', () => {
  const q = { x: 10, y: 10, date: '2026-11-17', startMin: 600, time: '10:00', professionalId: 'p1', professionalName: 'Bia', past: false }
  const { rerender } = render(<QuickMenu quick={q} desktop podeBloquear onClose={() => undefined} onNovo={() => undefined} onBloquear={() => undefined} />)
  expect(screen.getByRole('menuitem', { name: /Novo horário às 10:00/ })).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: /Bloquear horário/ })).toBeInTheDocument()
  rerender(<QuickMenu quick={{ ...q, past: true }} desktop podeBloquear onClose={() => undefined} onNovo={() => undefined} onBloquear={() => undefined} />)
  expect(screen.queryByRole('menuitem', { name: /Bloquear horário/ })).toBeNull()
  rerender(<QuickMenu quick={q} desktop podeBloquear={false} onClose={() => undefined} onNovo={() => undefined} onBloquear={() => undefined} />)
  expect(screen.queryByRole('menuitem', { name: /Bloquear horário/ })).toBeNull()
})

test('lista: ações por situação, WhatsApp, bloqueios e o vazio', () => {
  const itens = [item('p', 'PENDING'), item('f', 'CONFIRMED', true), item('g', 'CONFIRMED', false), item('d', 'COMPLETED')]
  const blocks = [{ id: 'b1', professionalId: 'p1', professionalName: 'Bia', startLabel: '12:00', endLabel: '13:00', real: { startDate: '2026-11-17', startTime: '12:00', endDate: '2026-11-17', endTime: '13:00' }, label: 'Almoço' }]
  const details = Object.fromEntries(itens.map((i) => [i.id, detalhe(i.id, i.status)]))
  montar(pagina({ view: 'lista', list: [dia(itens, blocks)], details }))
  expect(screen.getAllByRole('button', { name: 'Confirmar' })).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: 'Concluir' })).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: 'Cancelar' })).toHaveLength(3)
  expect(screen.getAllByRole('link', { name: /WhatsApp/ })).toHaveLength(4)
  expect(screen.getByText('Bloqueios')).toBeInTheDocument()
  expect(screen.getByText('Almoço', { exact: false })).toBeInTheDocument()
  cleanup()
  montar(pagina({ view: 'lista', list: [] }))
  expect(screen.getByText('Nenhum atendimento neste período.')).toBeInTheDocument()
})

test('barra: chips só com vários profissionais para quem vê tudo; Hoje em destaque; resumo', () => {
  montar(pagina())
  const chips = screen.getByRole('group', { name: 'Profissionais' })
  expect(within(chips).getByRole('link', { name: /Bia/ })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Hoje' })).toHaveAttribute('aria-current', 'date')
  expect(screen.getByText(/1 marcado · 0 concluídos · 12 livres · 1 bloqueio/)).toBeInTheDocument()
  cleanup()
  montar(pagina({ scope: 'own', professionals: [{ id: 'p1', name: 'Bia', avatarUrl: null, colorIndex: 0, unitIds: [] }] }))
  expect(screen.queryByRole('group', { name: 'Profissionais' })).toBeNull()
  expect(screen.getByRole('link', { name: 'Cancelados' })).toBeInTheDocument()
})

test('barra: filtro de unidade só em conta de várias unidades, guardado na URL (unidade=)', () => {
  montar(pagina())
  expect(screen.queryByRole('group', { name: 'Unidade' })).toBeNull()
  cleanup()
  const u = (id: string, name: string) => ({ id, name }) as AgendaPage['units'][number]
  montar(pagina({ units: [u('u1', 'Batel'), u('u2', 'Água Verde')], unitId: 'u2' }))
  const grupo = screen.getByRole('group', { name: 'Unidade' })
  expect(within(grupo).getByRole('link', { name: 'Água Verde' })).toHaveAttribute('aria-current', 'true')
  expect(within(grupo).getByRole('link', { name: 'Batel' }).getAttribute('href')).toContain('unidade=u1')
  expect(within(grupo).getByRole('link', { name: 'Todas as unidades' }).getAttribute('href')).not.toContain('unidade=')
  expect(screen.getByRole('link', { name: 'Hoje' }).getAttribute('href')).toContain('unidade=u2')
})

test('cancelar o atendimento aberto não deixa a pergunta de cancelar para o próximo', async () => {
  const ficha = (d: PageDetail | null) => (
    <ToastProvider>
      <AppointmentSheet detalhe={d} page={pagina()} onClose={() => undefined} />
    </ToastProvider>
  )
  const { rerender } = render(ficha(detalhe('a1', 'CONFIRMED')))
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(screen.getByText('Cancelar o atendimento de Cliente a1?')).toBeInTheDocument()
  // O atendimento some da página (cancelado, sem o chip Cancelados) e outro é aberto em seguida.
  rerender(ficha(null))
  rerender(ficha(detalhe('a2', 'CONFIRMED')))
  expect(screen.queryByText(/Cancelar o atendimento de/)).toBeNull()
})

test('a ficha aberta fecha de vez quando o atendimento sai da página', () => {
  const { rerender } = montar(pagina({ details: { a1: detalhe('a1', 'CONFIRMED') } }), { agendamento: 'a1' })
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  rerender(<AgendaPainel page={pagina()} termos={termos} abrir={null} agendamento="a1" podeBloquear podeCadastrar />)
  expect(screen.queryByRole('dialog')).toBeNull()
  rerender(<AgendaPainel page={pagina({ details: { a1: detalhe('a1', 'CANCELED') } })} termos={termos} abrir={null} agendamento="a1" podeBloquear podeCadastrar />)
  expect(screen.queryByRole('dialog')).toBeNull()
})
