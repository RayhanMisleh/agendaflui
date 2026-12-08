// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgendarFluxo } from '@/app/app/[slug]/(area)/agendar/AgendarFluxo'
import type { Consultas, PetDoFluxo } from '@/app/app/[slug]/(area)/agendar/tipos'

const acoes = vi.hoisted(() => ({ marcar: vi.fn(), remarcar: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/app/app/[slug]/(area)/agendar/actions', () => ({ marcarHorario: acoes.marcar, remarcarHorario: acoes.remarcar }))
vi.mock('@/app/app/[slug]/(area)/agendar/consultas', () => ({ servicosDoPet: vi.fn(), profissionaisPara: vi.fn(), semanasLivres: vi.fn() }))

const thor: PetDoFluxo = { id: 'thor', name: 'Thor', typeLabel: 'Cão médio', rangeLabel: '10 a 25 kg', variant: 'DOG_MEDIUM', photoUrl: null, bookable: true }
const mel: PetDoFluxo = { id: 'mel', name: 'Mel', typeLabel: 'Gato', rangeLabel: null, variant: 'CAT', photoUrl: null, bookable: false }

const banho = { id: 'banho', name: 'Banho', description: 'Banho com secagem', icon: 'bath' as const, priceCents: 8500, durationMin: 60, durationLabel: '1 h', clubOnly: false, locked: false }
const tosa = { id: 'tosa', name: 'Tosa', description: null, icon: 'scissors' as const, priceCents: 5000, durationMin: 90, durationLabel: '1 h 30', clubOnly: false, locked: false }

function consultas(o: Partial<Consultas> = {}): Consultas {
  return {
    servicos: vi.fn(async () => ({ ok: true as const, servicos: [banho, tosa] })),
    profissionais: vi.fn(async () => ({
      ok: true as const,
      profissionais: [
        { id: 'ana', name: 'Ana', avatarUrl: null },
        { id: 'bia', name: 'Bia', avatarUrl: null },
      ],
    })),
    semanas: vi.fn(async () => ({
      ok: true as const,
      dias: [
        { date: '2026-11-28', horarios: [{ iso: '2026-11-28T12:00:00.000Z', label: '09:00' }, { iso: '2026-11-28T17:30:00.000Z', label: '14:30' }] },
        { date: '2026-11-29', horarios: [] },
      ],
      anterior: null,
      proximo: null,
    })),
    ...o,
  }
}

function ver(c: Consultas, pets: PetDoFluxo[] = [thor]) {
  render(<AgendarFluxo slug="loja-a" today="2026-11-25" pets={pets} modo="novo" consultas={c} />)
  return userEvent.setup()
}

beforeEach(() => {
  acoes.marcar.mockReset()
})

test('serviços mostram o preço do porte do pet e o total corre na barra', async () => {
  const user = ver(consultas())
  expect(screen.getByRole('heading', { name: 'Quais serviços?' })).toBeInTheDocument()
  expect(await screen.findByText('1 h · R$ 85,00')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull()
  await user.click(screen.getByRole('checkbox', { name: /Banho/ }))
  await user.click(screen.getByRole('checkbox', { name: /Tosa/ }))
  expect(screen.getByText('Total R$ 135,00 · 2 h 30')).toBeInTheDocument()
})

test('gato com gatos desligados aparece desabilitado com o motivo', () => {
  ver(consultas(), [thor, { ...thor, id: 'rex', name: 'Rex' }, mel])
  expect(screen.getByRole('heading', { name: 'Para qual pet?' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: /Mel/ })).toBeDisabled()
  expect(screen.getByText('A loja não atende gatos no momento')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Adicionar pet' })).toHaveAttribute('href', '/loja-a/boas-vindas?novo=1&volta=%2Floja-a%2Fagendar')
})

test('serviço vazio diz o que fazer', async () => {
  ver(consultas({ servicos: vi.fn(async () => ({ ok: true as const, servicos: [] })) }))
  expect(await screen.findByText('Nenhum serviço para Cão médio agora. Fale com a loja.')).toBeInTheDocument()
})

test('falha de consulta mostra a mensagem e Tentar de novo', async () => {
  const servicos = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, message: 'Não foi possível concluir agora.', reentrar: null })
    .mockResolvedValue({ ok: true, servicos: [banho] })
  const user = ver(consultas({ servicos }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível concluir agora.')
  await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))
  expect(await screen.findByRole('checkbox', { name: /Banho/ })).toBeInTheDocument()
  expect(servicos).toHaveBeenCalledTimes(2)
})

async function ateOHorario(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole('checkbox', { name: /Banho/ })
  await user.click(screen.getByRole('checkbox', { name: /Banho/ }))
  await user.click(screen.getByRole('button', { name: 'Continuar' }))
  await user.click(await screen.findByRole('radio', { name: /Ana/ }))
  await user.click(screen.getByRole('button', { name: 'Continuar' }))
}

test('escolher horário mostra a barra Continuar com o resumo; "Qualquer um" vem primeiro', async () => {
  const user = ver(consultas())
  await screen.findByRole('checkbox', { name: /Banho/ })
  await user.click(screen.getByRole('checkbox', { name: /Banho/ }))
  await user.click(screen.getByRole('button', { name: 'Continuar' }))
  const radios = await screen.findAllByRole('radio')
  expect(radios[0]).toHaveAccessibleName(/Qualquer um/)
  await user.click(screen.getByRole('radio', { name: /Ana/ }))
  expect(screen.getByText('Ana', { selector: '.af-cl-bar__summary' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Continuar' }))
  expect(await screen.findByRole('heading', { name: 'Quando?' })).toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: '14:30' }))
  expect(screen.getByText('sábado, 28 de novembro, 14:30')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Continuar' })).toBeInTheDocument()
})

test('grade de dias: dia da semana em cima, dia sem horário desabilitado e o título com o dia escolhido', async () => {
  const user = ver(consultas())
  await ateOHorario(user)
  expect(await screen.findByRole('radio', { name: 'sábado, 28 de novembro' })).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByRole('radio', { name: 'domingo, 29 de novembro, sem horário' })).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByRole('heading', { name: 'Horários disponíveis no dia 28 de novembro' })).toBeInTheDocument()
  expect(screen.getByText('Novembro de 2026')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Próximas semanas' })).toBeDisabled()
})

test('semanas sem nenhum horário avisam', async () => {
  const user = ver(consultas({ semanas: vi.fn(async () => ({ ok: true as const, dias: [{ date: '2026-11-28', horarios: [] }], anterior: null, proximo: '2026-12-26' })) }))
  await ateOHorario(user)
  expect(await screen.findByText('Sem horários livres nestes dias. Veja as próximas semanas.')).toBeInTheDocument()
})

test('próximas semanas pedem o bloco seguinte ao servidor', async () => {
  const semanas = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, dias: [{ date: '2026-11-28', horarios: [] }], anterior: null, proximo: '2026-12-23' })
    .mockResolvedValue({ ok: true, dias: [{ date: '2026-12-23', horarios: [{ iso: '2026-12-23T12:00:00.000Z', label: '09:00' }] }], anterior: '2026-11-25', proximo: null })
  const user = ver(consultas({ semanas }))
  await ateOHorario(user)
  await user.click(await screen.findByRole('button', { name: 'Próximas semanas' }))
  expect(await screen.findByRole('heading', { name: 'Horários disponíveis no dia 23 de dezembro' })).toBeInTheDocument()
  expect(semanas).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-12-23' }))
})

test('só um profissional faz os serviços: o passo some e vai direto ao horário', async () => {
  const user = ver(consultas({ profissionais: vi.fn(async () => ({ ok: true as const, profissionais: [{ id: 'ana', name: 'Ana', avatarUrl: null }] })) }))
  await screen.findByRole('checkbox', { name: /Banho/ })
  await user.click(screen.getByRole('checkbox', { name: /Banho/ }))
  await user.click(screen.getByRole('button', { name: 'Continuar' }))
  expect(await screen.findByRole('heading', { name: 'Quando?' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Com quem?' })).toBeNull()
})

test('confirmar mostra o resumo; horário tomado volta ao horário com aviso e sugestões', async () => {
  acoes.marcar.mockResolvedValue({
    ok: false,
    message: 'Esse horário acabou de ser ocupado. Escolha outro.',
    fields: {},
    values: {},
    conflict: { nearest: [{ iso: '2026-11-28T18:00:00.000Z', label: '15:00', date: '2026-11-28' }] },
  })
  const user = ver(consultas())
  await ateOHorario(user)
  await user.click(await screen.findByRole('button', { name: '14:30' }))
  await user.click(screen.getByRole('button', { name: 'Continuar' }))
  expect(screen.getByRole('heading', { name: 'Tudo certo?' })).toBeInTheDocument()
  const resumo = screen.getByRole('heading', { name: 'Tudo certo?' }).closest('section') as HTMLElement
  expect(within(resumo).getByText('R$ 85,00', { selector: 'span' })).toBeInTheDocument()
  await user.type(screen.getByLabelText('Recado para a loja'), 'Cuidado com o secador')
  await user.click(screen.getByRole('button', { name: 'Confirmar horário' }))
  await waitFor(() => expect(acoes.marcar).toHaveBeenCalledTimes(1))
  const fd = acoes.marcar.mock.calls[0]?.[2] as FormData
  expect(fd.get('petId')).toBe('thor')
  expect(fd.getAll('serviceIds')).toEqual(['banho'])
  expect(fd.get('professionalId')).toBe('ana')
  expect(fd.get('startsAt')).toBe('2026-11-28T17:30:00.000Z')
  expect(fd.get('customerNote')).toBe('Cuidado com o secador')
  expect(String(fd.get('key'))).toMatch(/^[A-Za-z0-9_-]{8,80}$/)
  expect(await screen.findByRole('heading', { name: 'Quando?' })).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('Esse horário acabou de ser ocupado. Escolha outro.')
  await user.click(screen.getByRole('button', { name: '15:00' }))
  expect(screen.getByRole('button', { name: 'Continuar' })).toBeInTheDocument()
  // a mesma chave segue no segundo envio
  await user.click(screen.getByRole('button', { name: 'Continuar' }))
  await user.click(screen.getByRole('button', { name: 'Confirmar horário' }))
  await waitFor(() => expect(acoes.marcar).toHaveBeenCalledTimes(2))
  expect((acoes.marcar.mock.calls[1]?.[2] as FormData).get('key')).toBe(fd.get('key'))
  expect((acoes.marcar.mock.calls[1]?.[2] as FormData).get('startsAt')).toBe('2026-11-28T18:00:00.000Z')
})

describe('agendar começando pelo serviço', () => {
  const rex: PetDoFluxo = { ...thor, id: 'rex', name: 'Rex' }
  const pedidos = [{ id: 'banho', name: 'Banho' }]

  test('2 pets: abre no pet; escolhido o pet, Continuar vai direto a "Com quem?" com o serviço marcado', async () => {
    const c = consultas()
    render(<AgendarFluxo slug="loja-a" today="2026-11-25" pets={[thor, rex]} modo="novo" consultas={c} inicial={{ petId: null, serviceIds: [], pedidos }} />)
    const user = userEvent.setup()
    expect(screen.getByRole('heading', { name: 'Para qual pet?' })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: /Rex/ }))
    await waitFor(() => expect(c.servicos).toHaveBeenCalledWith('rex'))
    await waitFor(() => expect(c.profissionais).toHaveBeenCalledWith(['banho']))
    await user.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(await screen.findByRole('checkbox', { name: /Banho/ })).toBeChecked()
  })

  test('serviço que não é feito para o pet escolhido: cai, com aviso, e o fluxo para na lista de serviços', async () => {
    const c = consultas({ servicos: vi.fn(async () => ({ ok: true as const, servicos: [tosa] })) })
    render(<AgendarFluxo slug="loja-a" today="2026-11-25" pets={[thor, rex]} modo="novo" consultas={c} inicial={{ petId: null, serviceIds: [], pedidos }} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: /Rex/ }))
    expect(await screen.findByRole('status')).toHaveTextContent('Banho não é oferecido para Rex.')
    await user.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(await screen.findByRole('heading', { name: 'Quais serviços?' })).toBeInTheDocument()
    expect(screen.getByText('Banho não é oferecido para Rex.')).toBeInTheDocument()
    expect(await screen.findByRole('checkbox', { name: /Tosa/ })).not.toBeChecked()
  })

  test('1 pet: o aviso do servidor aparece no passo onde o fluxo abre', () => {
    render(<AgendarFluxo slug="loja-a" today="2026-11-25" pets={[thor]} modo="novo" consultas={consultas()} inicial={{ petId: 'thor', serviceIds: [], aviso: 'Tosa não é oferecido para Thor.' }} />)
    expect(screen.getByRole('heading', { name: 'Quais serviços?' })).toBeInTheDocument()
    expect(screen.getByText('Tosa não é oferecido para Thor.')).toBeInTheDocument()
  })

  test('o passo de serviços leva a capa do serviço (o mesmo visual do Início)', async () => {
    const { container } = render(<AgendarFluxo slug="loja-a" today="2026-11-25" pets={[thor]} modo="novo" consultas={consultas()} />)
    await screen.findByRole('checkbox', { name: /Banho/ })
    expect(container.querySelectorAll('.af-cl-choice--svc .af-cl-svcart')).toHaveLength(2)
  })
})

test('remarcar com o profissional que não atende mais: volta a "Com quem?" e explica', async () => {
  const c = consultas({
    profissionais: vi.fn(async () => ({
      ok: true as const,
      profissionais: [
        { id: 'bia', name: 'Bia', avatarUrl: null },
        { id: 'caio', name: 'Caio', avatarUrl: null },
      ],
    })),
  })
  render(
    <AgendarFluxo
      slug="loja-a"
      today="2026-11-25"
      pets={[thor]}
      modo="remarcar"
      consultas={c}
      remarcacao={{ id: 'h1', petId: 'thor', petName: 'Thor', serviceIds: ['banho'], services: [{ name: 'Banho', priceCents: 8500 }], totalCents: 8500, professionalId: 'ana', professionalName: 'Ana' }}
    />,
  )
  expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  expect(screen.getByText('Ana não atende mais este serviço. Escolha outro profissional.')).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: /Bia/ })).not.toBeChecked()
})
