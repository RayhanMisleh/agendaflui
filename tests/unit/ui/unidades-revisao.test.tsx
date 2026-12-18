// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { vi } from 'vitest'
import { ToastProvider } from '@/ui/components'
import type { AgendaPage, PageDetail } from '@/server/domain/scheduling/agenda-page'

const consultas = vi.hoisted(() => ({ buscarClientes: vi.fn(), buscarHorarios: vi.fn(), petsDoCliente: vi.fn(), servicosDoPet: vi.fn(), cadastrarClienteRapido: vi.fn() }))
vi.mock('@/app/app/painel/agenda/consultas', () => consultas)
vi.mock('@/app/app/painel/agenda/actions', () => ({ marcarHorario: vi.fn(), mudarSituacao: vi.fn(), avisarLivre: vi.fn(), ajustarAtendimento: vi.fn(), remarcarAtendimento: vi.fn() }))
vi.mock('@/app/app/painel/equipe/actions', () => ({ bloquearHorario: vi.fn(), removerBloqueio: vi.fn() }))
vi.mock('@/app/app/painel/configuracoes/actions', () => ({ consultarCepDaUnidade: vi.fn() }))
vi.mock('@/app/app/painel/comecar/actions', () => ({ salvarUnidades: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/painel/agenda', useSearchParams: () => new URLSearchParams() }))

import { AppointmentSheet } from '@/app/app/painel/agenda/AppointmentSheet'
import { BookingSheet } from '@/app/app/painel/agenda/BookingSheet'
import { HorarioFields } from '@/app/app/painel/agenda/HorarioFields'
import { PassoUnidades } from '@/app/app/painel/comecar/_passos/PassoUnidades'
import { buscaDeCep, UnidadeCampos } from '@/app/_lib/UnidadeCampos'
import { UnidadesEditor } from '@/app/_lib/UnidadesEditor'
import { BlocoUnidade } from '@/app/app/[slug]/(area)/agendar/blocos/BlocoUnidade'

const unidades = [
  { id: 'u1', name: 'Moema' },
  { id: 'u2', name: 'Batel' },
]
const page = {
  professionals: [{ id: 'p1', name: 'Ana', unitIds: ['u2'] }],
  // Quem só atende na outra unidade segue na lista de quem pode receber a marcação.
  bookable: [
    { id: 'p1', name: 'Ana', unitIds: ['u2'] },
    { id: 'p2', name: 'Caio', unitIds: ['u1'] },
  ],
  units: unidades,
  unitId: 'u2',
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

afterEach(() => vi.resetAllMocks())

describe('Marcar horário em várias unidades', () => {
  const abrir = () =>
    render(
      <ToastProvider>
        <BookingSheet open onClose={() => undefined} page={page} prefill={{ professionalId: '', date: '2026-11-17', time: '10:00' }} termos={termos} podeCadastrar />
      </ToastProvider>,
    )

  test('a unidade vem do filtro e viaja num campo escondido (o formulário voltar ao inicial não a perde)', () => {
    abrir()
    expect(document.querySelector('input[type="hidden"][name="unitId"]')).toHaveValue('u2')
    expect(document.querySelector('select[name="unitId"]')).toBeNull()
  })

  test('trocar a unidade traz quem atende só nela, mesmo com o filtro da agenda em outra', async () => {
    abrir()
    await userEvent.click(screen.getByRole('button', { name: 'Mudar' }))
    expect(screen.queryByRole('option', { name: 'Caio' })).toBeNull()
    await userEvent.selectOptions(screen.getByLabelText('Unidade'), 'u1')
    expect(screen.getByRole('option', { name: 'Caio' })).toBeInTheDocument()
    expect(document.querySelector('input[type="hidden"][name="unitId"]')).toHaveValue('u1')
  })
})

describe('HorarioFields sem unidade', () => {
  function Caixa() {
    const [date, setDate] = useState('2026-11-17')
    const [time, setTime] = useState('')
    const [chosen, setChosen] = useState('')
    return <HorarioFields serviceIds={['s1']} professionalId="" needsUnit date={date} onDate={setDate} time={time} onTime={setTime} chosen={chosen} onChosen={setChosen} prefillTime="" conflict={undefined} errors={{}} idPrefix="t" />
  }
  test('mostra um aviso neutro, sem caixa de erro e sem consultar', () => {
    render(<Caixa />)
    expect(screen.getByText('Escolha a unidade para ver os horários livres.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(consultas.buscarHorarios).not.toHaveBeenCalled()
  })
})

describe('Editar o atendimento: Unidade', () => {
  const detalhe = {
    id: 'a1',
    status: 'CONFIRMED',
    date: '2026-11-17',
    startLabel: '10:00',
    endLabel: '10:45',
    startsAtIso: '2026-11-17T13:00:00.000Z',
    customer: { id: 'c1', name: 'Marina', phoneLabel: null },
    professional: { id: 'p1', name: 'Ana' },
    pet: null,
    unit: { id: 'u2', name: 'Batel', addressLabel: '', phoneLabel: null },
    squeezeIn: false,
    items: [{ serviceId: 's1', name: 'Banho', priceCents: 5000, durationMin: 45, variant: null }],
    totalCents: 5000,
    totalDurationMin: 45,
    notes: null,
    customerNote: null,
    canFreeEarly: false,
    canFinish: false,
  } as unknown as PageDetail

  test('traz só as unidades em que o profissional do atendimento atende, com a atual marcada', async () => {
    render(
      <ToastProvider>
        <AppointmentSheet detalhe={detalhe} page={{ ...page, bookable: [{ id: 'p1', name: 'Ana', unitIds: ['u1', 'u2'] }] } as AgendaPage} onClose={() => undefined} onReschedule={() => undefined} />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Editar' }))
    const campo = screen.getByLabelText('Unidade')
    expect(campo).toHaveValue('u2')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(expect.arrayContaining(['Moema', 'Batel']))
    expect(document.querySelector('input[type="hidden"][name="unitId"]')).toHaveValue('u2')
  })

  test('o endereço vazio da unidade não deixa linha em branco na ficha', () => {
    render(
      <ToastProvider>
        <AppointmentSheet detalhe={detalhe} page={page} onClose={() => undefined} onReschedule={() => undefined} />
      </ToastProvider>,
    )
    const linha = screen.getByText('Unidade').closest('div')
    expect(linha).toHaveTextContent('Batel')
    expect(linha?.querySelector('br')).toBeNull()
  })
})

describe('Começo da conta: passo Unidades', () => {
  test('"Sim, mais de uma" vai num campo escondido, então um erro não o volta para "Não"', async () => {
    render(<PassoUnidades existentes={0} franquia={false} />)
    expect(document.querySelector('input[type="hidden"][name="multi"]')).toHaveValue('nao')
    await userEvent.selectOptions(screen.getByLabelText('Você tem mais de uma loja?'), 'sim')
    expect(document.querySelector('input[type="hidden"][name="multi"]')).toHaveValue('sim')
    expect(document.querySelector('select[name="multi"]')).toBeNull()
  })
})

describe('CEP da unidade (ViaCEP)', () => {
  const erros = {}
  test('com os 8 números, preenche rua, cidade e estado', async () => {
    const buscar = vi.fn().mockResolvedValue({ address: { street: 'Av. do Batel', city: 'Curitiba', state: 'PR' }, aviso: null })
    render(<UnidadeCampos valores={{}} erros={erros} buscarCep={buscar} />)
    await userEvent.type(screen.getByLabelText('CEP'), '80420090')
    await waitFor(() => expect(screen.getByLabelText('Cidade')).toHaveValue('Curitiba'))
    expect(buscar).toHaveBeenCalledWith('80420090')
    expect(screen.getByLabelText(/^Endereço/)).toHaveValue('Av. do Batel')
    expect(screen.getByLabelText(/^Estado/)).toHaveValue('PR')
  })

  test('CEP que não existe mostra o aviso e deixa digitar', async () => {
    const buscar = vi.fn().mockResolvedValue({ address: null, aviso: 'CEP não encontrado. Confira os números ou preencha o endereço.' })
    render(<UnidadeCampos valores={{}} erros={erros} buscarCep={buscar} />)
    await userEvent.type(screen.getByLabelText('CEP'), '00000000')
    expect(await screen.findByText(/CEP não encontrado/)).toBeInTheDocument()
    expect(screen.getByLabelText('Cidade')).toHaveValue('')
  })

  test('buscaDeCep traduz o estado da ação de servidor', async () => {
    const ok = buscaDeCep(async () => ({ ok: true, message: '', values: { street: 'Rua A', city: 'Curitiba', state: 'PR' } }))
    expect(await ok('80420090')).toEqual({ address: { street: 'Rua A', city: 'Curitiba', state: 'PR' }, aviso: null })
    const falha = buscaDeCep(async () => ({ ok: false, message: 'CEP não encontrado.', values: {} }))
    expect(await falha('00000000')).toEqual({ address: null, aviso: 'CEP não encontrado.' })
  })
})

describe('Configurações → Unidades', () => {
  const acao = vi.fn()
  const acoes = { franquia: acao, criar: acao, salvar: acao, arquivar: acao, mover: acao, restaurar: acao, cep: acao }
  const linha = { id: 'u1', name: 'Moema', addressLine: 'Rua A', city: 'São Paulo', state: 'SP', postalCodeLabel: '', phoneLabel: null, active: true }

  test('arquivar pede confirmação antes de qualquer ação', async () => {
    render(<UnidadesEditor isFranchise={false} units={[linha]} acoes={acoes} />)
    await userEvent.click(screen.getByRole('button', { name: 'Arquivar' }))
    expect(await screen.findByText('Arquivar Moema?')).toBeInTheDocument()
    expect(acao).not.toHaveBeenCalled()
  })

  test('unidades arquivadas aparecem numa lista com "Restaurar"; sem arquivadas, a lista não existe', () => {
    const { rerender } = render(<UnidadesEditor isFranchise={false} units={[linha]} acoes={acoes} />)
    expect(screen.queryByText('Unidades arquivadas')).toBeNull()
    rerender(<UnidadesEditor isFranchise={false} units={[linha]} arquivadas={[{ id: 'u9', name: 'Norte', addressLabel: '' }]} acoes={acoes} />)
    expect(screen.getByText('Unidades arquivadas')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Restaurar' })).toBeInTheDocument()
  })
})

describe('Qual unidade? (cliente)', () => {
  test('unidade sem endereço não mostra a linha do pino', () => {
    const { container } = render(
      <BlocoUnidade
        pedido={{ ok: true, obrigatoria: true, unidades: [{ id: 'u1', name: 'Norte', addressLabel: '', phoneLabel: null }] }}
        tentar={() => undefined}
        rolar={false}
        escolhida={null}
        onEscolher={() => undefined}
      />,
    )
    expect(screen.getByText('Norte')).toBeInTheDocument()
    expect(container.querySelector('.af-cl-unit__line')).toBeNull()
  })
})
