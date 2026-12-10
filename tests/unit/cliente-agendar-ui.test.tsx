// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgendarCascata } from '@/app/app/[slug]/(area)/agendar/AgendarCascata'
import type { Consultas, PetDoFluxo } from '@/app/app/[slug]/(area)/agendar/tipos'

const acoes = vi.hoisted(() => ({ marcar: vi.fn(), remarcar: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/app/app/[slug]/(area)/agendar/actions', () => ({ marcarHorario: acoes.marcar, remarcarHorario: acoes.remarcar }))
vi.mock('@/app/app/[slug]/(area)/agendar/consultas', () => ({ servicosDoPet: vi.fn(), profissionaisPara: vi.fn(), semanasLivres: vi.fn() }))

const thor: PetDoFluxo = { id: 'thor', name: 'Thor', typeLabel: 'Cão médio', rangeLabel: '10 a 25 kg', variant: 'DOG_MEDIUM', photoUrl: null, bookable: true }
const rex: PetDoFluxo = { ...thor, id: 'rex', name: 'Rex' }
const mel: PetDoFluxo = { id: 'mel', name: 'Mel', typeLabel: 'Gato', rangeLabel: null, variant: 'CAT', photoUrl: null, bookable: false }

const banho = { id: 'banho', name: 'Banho', description: 'Banho com secagem', icon: 'bath' as const, imageUrl: '/banho.jpg', priceCents: 8500, durationMin: 60, durationLabel: '1 h', clubOnly: false, locked: false }
const tosa = { id: 'tosa', name: 'Tosa', description: null, icon: 'scissors' as const, imageUrl: null, priceCents: 5000, durationMin: 90, durationLabel: '1 h 30', clubOnly: false, locked: false }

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

type Extra = Partial<React.ComponentProps<typeof AgendarCascata>>
function ver(c: Consultas, pets: PetDoFluxo[] = [thor], extra: Extra = {}) {
  render(<AgendarCascata slug="loja-a" today="2026-11-25" pets={pets} modo="novo" consultas={c} {...extra} />)
  return userEvent.setup()
}

const servico = (nome: RegExp) => screen.findByRole('checkbox', { name: nome })
const titulo = (nome: string) => screen.queryByRole('heading', { name: nome })

beforeEach(() => {
  acoes.marcar.mockReset()
})

test('os serviços vêm num carrossel com a foto (ou a arte) de cada um, e a soma corre embaixo', async () => {
  const user = ver(consultas())
  expect(titulo('Qual serviço?')).toBeInTheDocument()
  expect(titulo('Com quem?')).toBeNull()
  const banhoCartao = await servico(/Banho/)
  expect(screen.getByRole('region', { name: 'Serviços' })).toHaveAttribute('aria-roledescription', 'carrossel')
  expect(document.querySelector('img[src="/banho.jpg"]')).not.toBeNull()
  expect(document.querySelectorAll('.af-cl-svcart')).toHaveLength(1)
  await user.click(banhoCartao)
  await user.click(screen.getByRole('checkbox', { name: /Tosa/ }))
  expect(screen.getByText('2 serviços, 2 h 30, R$ 135,00')).toBeInTheDocument()
})

test('cada escolha faz surgir o bloco seguinte abaixo, sem tirar os de cima', async () => {
  const user = ver(consultas())
  await user.click(await servico(/Banho/))
  expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  const quem = screen.getByRole('region', { name: 'Profissionais' })
  expect(within(quem).getAllByRole('button')[0]).toHaveAccessibleName(/Qualquer um/)
  expect(titulo('Qual dia?')).toBeNull()
  await user.click(within(quem).getByRole('button', { name: /Ana/ }))
  expect(await screen.findByRole('heading', { name: 'Qual dia?' })).toBeInTheDocument()
  // o dia sem horário nem aparece; escolhido o dia, surgem os horários
  expect(screen.queryByRole('button', { name: /domingo/ })).toBeNull()
  await user.click(await screen.findByRole('button', { name: 'sábado, 28 de novembro' }))
  expect(await screen.findByRole('heading', { name: 'Qual horário?' })).toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'Manhã' })).toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'Tarde' })).toBeInTheDocument()
  expect(titulo('Tudo certo?')).toBeNull()
  await user.click(screen.getByRole('button', { name: '14:30' }))
  expect(screen.getByRole('heading', { name: 'Tudo certo?' })).toBeInTheDocument()
  expect(titulo('Qual serviço?')).toBeInTheDocument()
})

test('mudar o serviço esconde de novo o que dependia dele', async () => {
  const user = ver(consultas())
  await user.click(await servico(/Banho/))
  await user.click(await screen.findByRole('button', { name: /Ana/ }))
  await screen.findByRole('heading', { name: 'Qual dia?' })
  await user.click(screen.getByRole('checkbox', { name: /Tosa/ }))
  await waitFor(() => expect(titulo('Qual dia?')).toBeNull())
  expect(titulo('Com quem?')).toBeInTheDocument()
})

test('com 2+ pets a cascata começa no pet; gato com gatos desligados aparece desabilitado com o motivo', async () => {
  const user = ver(consultas(), [thor, rex, mel])
  expect(titulo('Para qual pet?')).toBeInTheDocument()
  expect(titulo('Qual serviço?')).toBeNull()
  expect(screen.getByRole('button', { name: /Mel/ })).toBeDisabled()
  expect(screen.getByText('A loja não atende gatos no momento')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Adicionar pet' })).toHaveAttribute('href', '/loja-a/boas-vindas?novo=1&volta=%2Floja-a')
  await user.click(screen.getByRole('button', { name: /Rex/ }))
  expect(await servico(/Banho/)).toBeInTheDocument()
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
  expect(await servico(/Banho/)).toBeInTheDocument()
  expect(servicos).toHaveBeenCalledTimes(2)
})

test('só um profissional faz os serviços: o bloco some e vai direto ao dia', async () => {
  const user = ver(consultas({ profissionais: vi.fn(async () => ({ ok: true as const, profissionais: [{ id: 'ana', name: 'Ana', avatarUrl: null }] })) }))
  await user.click(await servico(/Banho/))
  expect(await screen.findByRole('heading', { name: 'Qual dia?' })).toBeInTheDocument()
  expect(titulo('Com quem?')).toBeNull()
})

test('dias livres numa faixa: "Mais datas" pede o bloco seguinte ao servidor', async () => {
  const semanas = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, dias: [{ date: '2026-11-28', horarios: [{ iso: '2026-11-28T12:00:00.000Z', label: '09:00' }] }], anterior: null, proximo: '2026-12-23' })
    .mockResolvedValue({ ok: true, dias: [{ date: '2026-12-23', horarios: [{ iso: '2026-12-23T12:00:00.000Z', label: '09:00' }] }], anterior: '2026-11-25', proximo: null })
  const user = ver(consultas({ semanas }))
  await user.click(await servico(/Banho/))
  await user.click(await screen.findByRole('button', { name: /Ana/ }))
  await user.click(await screen.findByRole('button', { name: 'Mais datas' }))
  expect(await screen.findByRole('button', { name: 'quarta-feira, 23 de dezembro' })).toBeInTheDocument()
  expect(semanas).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-12-23' }))
  expect(screen.getByRole('button', { name: 'sábado, 28 de novembro' })).toBeInTheDocument()
})

test('confirmar leva o pedido certo; horário tomado volta ao horário com aviso e sugestões; marcado vira a comemoração', async () => {
  acoes.marcar.mockResolvedValueOnce({
    ok: false,
    message: 'Esse horário acabou de ser ocupado. Escolha outro.',
    fields: {},
    values: {},
    conflict: { nearest: [{ iso: '2026-11-28T18:00:00.000Z', label: '15:00', date: '2026-11-28' }] },
  })
  acoes.marcar.mockResolvedValueOnce({ ok: true, message: null, fields: {}, values: { id: 'h9', status: 'CONFIRMED' } })
  const user = ver(consultas(), [thor], { agenda: <p>Google Agenda aqui</p> })
  await user.click(await servico(/Banho/))
  await user.click(await screen.findByRole('button', { name: /Ana/ }))
  await user.click(await screen.findByRole('button', { name: 'sábado, 28 de novembro' }))
  await user.click(await screen.findByRole('button', { name: '14:30' }))
  const resumo = screen.getByRole('heading', { name: 'Tudo certo?' }).closest('section') as HTMLElement
  expect(within(resumo).getByText('R$ 85,00', { selector: 'span' })).toBeInTheDocument()
  await user.click(within(resumo).getByText('Deixar um recado para a loja'))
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
  // tomado: o resumo some, o aviso e a sugestão aparecem no bloco do horário
  expect(await screen.findByRole('alert')).toHaveTextContent('Esse horário acabou de ser ocupado. Escolha outro.')
  expect(titulo('Tudo certo?')).toBeNull()
  await user.click(screen.getByRole('button', { name: '15:00' }))
  await user.click(screen.getByRole('button', { name: 'Confirmar horário' }))
  await waitFor(() => expect(acoes.marcar).toHaveBeenCalledTimes(2))
  expect((acoes.marcar.mock.calls[1]?.[2] as FormData).get('key')).toBe(fd.get('key'))
  expect((acoes.marcar.mock.calls[1]?.[2] as FormData).get('startsAt')).toBe('2026-11-28T18:00:00.000Z')
  // marcado: a comemoração toma o lugar da cascata, sem página nova
  expect(await screen.findByRole('heading', { name: 'Horário marcado' })).toBeInTheDocument()
  expect(screen.getByText('Google Agenda aqui')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Ver detalhes' })).toHaveAttribute('href', '/loja-a/horarios/h9')
  expect(titulo('Qual serviço?')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Agendar outro horário' }))
  expect(await servico(/Banho/)).not.toBeChecked()
})

describe('agendar começando pelo serviço', () => {
  const pedidos = [{ id: 'banho', name: 'Banho' }]

  test('2 pets: abre no pet; escolhido o pet, o serviço já vem marcado e segue "Com quem?"', async () => {
    const c = consultas()
    const user = ver(c, [thor, rex], { inicial: { petId: null, serviceIds: [], pedidos } })
    await user.click(screen.getByRole('button', { name: /Rex/ }))
    await waitFor(() => expect(c.servicos).toHaveBeenCalledWith('rex'))
    expect(await servico(/Banho/)).toBeChecked()
    expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  })

  test('serviço que não é feito para o pet escolhido: cai, com aviso, e a cascata fica nos serviços', async () => {
    const c = consultas({ servicos: vi.fn(async () => ({ ok: true as const, servicos: [tosa] })) })
    const user = ver(c, [thor, rex], { inicial: { petId: null, serviceIds: [], pedidos } })
    await user.click(screen.getByRole('button', { name: /Rex/ }))
    expect(await screen.findByText('Banho não é oferecido para Rex.')).toBeInTheDocument()
    expect(await servico(/Tosa/)).not.toBeChecked()
    expect(titulo('Com quem?')).toBeNull()
  })

  test('1 pet: o aviso do servidor aparece e a cascata abre nos serviços', async () => {
    ver(consultas(), [thor], { inicial: { petId: 'thor', serviceIds: [], aviso: 'Tosa não é oferecido para Thor.' } })
    expect(screen.getByText('Tosa não é oferecido para Thor.')).toBeInTheDocument()
    expect(titulo('Qual serviço?')).toBeInTheDocument()
  })
})

test('com horário futuro a cascata fica atrás de "Agendar outro horário", a menos que venha aberta', async () => {
  const user = ver(consultas(), [thor], { recolhida: true })
  expect(titulo('Qual serviço?')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Agendar outro horário' }))
  expect(await servico(/Banho/)).toBeInTheDocument()
})

test('remarcar com o profissional que não atende mais: mostra "Com quem?" e explica', async () => {
  const c = consultas({
    profissionais: vi.fn(async () => ({
      ok: true as const,
      profissionais: [
        { id: 'bia', name: 'Bia', avatarUrl: null },
        { id: 'caio', name: 'Caio', avatarUrl: null },
      ],
    })),
  })
  ver(c, [thor], { modo: 'remarcar', remarcacao: { id: 'h1', petId: 'thor', petName: 'Thor', serviceIds: ['banho'], services: [{ name: 'Banho', priceCents: 8500 }], totalCents: 8500, professionalId: 'ana', professionalName: 'Ana' } })
  expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  expect(await screen.findByText('Ana não atende mais este serviço. Escolha outro profissional.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Bia/ })).toHaveAttribute('aria-pressed', 'false')
  expect(titulo('Qual serviço?')).toBeNull()
})

describe('rolagem, foco e o que o servidor gravou', () => {
  const rolar = vi.fn()
  beforeEach(() => {
    rolar.mockReset()
    Element.prototype.scrollIntoView = rolar
    window.location.hash = ''
  })
  afterEach(() => {
    document.getElementById('agendar')?.remove()
  })

  const marcar = async (user: ReturnType<typeof userEvent.setup>, quem: RegExp) => {
    await user.click(await servico(/Banho/))
    await user.click(await screen.findByRole('button', { name: quem }))
    await user.click(await screen.findByRole('button', { name: 'sábado, 28 de novembro' }))
    await user.click(await screen.findByRole('button', { name: '14:30' }))
    await user.click(screen.getByRole('button', { name: 'Confirmar horário' }))
  }

  test('marcado: o foco vai ao título, a rolagem ao topo da comemoração, e "Qualquer um" mostra quem foi designado e o total gravado', async () => {
    acoes.marcar.mockResolvedValueOnce({ ok: true, message: null, fields: {}, values: { id: 'h9', status: 'CONFIRMED', professionalName: 'Bia', totalCents: '9000' } })
    const user = ver(consultas())
    await marcar(user, /Qualquer um/)
    const t = await screen.findByRole('heading', { name: 'Horário marcado' })
    expect(t).toHaveFocus()
    const secao = t.closest('section')
    const i = rolar.mock.contexts.lastIndexOf(secao)
    expect(rolar.mock.calls[i]?.[0]).toMatchObject({ block: 'start' })
    const linha = (nome: string) => screen.getByText(nome, { selector: 'dt' }).parentElement as HTMLElement
    expect(within(linha('Com')).getByText('Bia')).toBeInTheDocument()
    expect(within(linha('Total')).getByText('R$ 90,00')).toBeInTheDocument()
  })

  test('horário tomado num dia da segunda leva: o aviso e as sugestões aparecem, e a faixa volta ao dia escolhido', async () => {
    const dia = (date: string, horas: string[]) => ({ date, horarios: horas.map((h) => ({ iso: `${date}T${h}:00.000Z`, label: h })) })
    const semanas = vi.fn(async (q: { from: string }) =>
      q.from === '2026-11-25'
        ? { ok: true as const, dias: [dia('2026-11-28', ['12:00'])], anterior: null, proximo: '2026-12-23' }
        : { ok: true as const, dias: [dia('2026-12-23', ['12:00', '13:00'])], anterior: '2026-11-25', proximo: null },
    )
    acoes.marcar.mockResolvedValueOnce({ ok: false, message: 'Esse horário acabou de ser ocupado. Escolha outro.', fields: {}, values: {}, conflict: { nearest: [{ iso: '2026-12-23T13:00:00.000Z', label: '13:00', date: '2026-12-23' }] } })
    const user = ver(consultas({ semanas }))
    await user.click(await servico(/Banho/))
    await user.click(await screen.findByRole('button', { name: /Ana/ }))
    await user.click(await screen.findByRole('button', { name: 'Mais datas' }))
    await user.click(await screen.findByRole('button', { name: 'quarta-feira, 23 de dezembro' }))
    await user.click(await screen.findByRole('button', { name: '12:00' }))
    await user.click(screen.getByRole('button', { name: 'Confirmar horário' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Esse horário acabou de ser ocupado. Escolha outro.')
    expect(screen.getAllByRole('button', { name: /^13:00/ }).length).toBeGreaterThan(0)
    // a leva do dia escolhido é relida: o dia volta marcado, com seus horários
    expect(await screen.findByRole('button', { name: 'quarta-feira, 23 de dezembro' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('horário tomado que era o último do dia: o aviso e as sugestões continuam na tela', async () => {
    const lista = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, dias: [{ date: '2026-11-28', horarios: [{ iso: '2026-11-28T17:30:00.000Z', label: '14:30' }] }], anterior: null, proximo: null })
      .mockResolvedValue({ ok: true, dias: [{ date: '2026-11-28', horarios: [] }], anterior: null, proximo: null })
    acoes.marcar.mockResolvedValueOnce({ ok: false, message: 'Esse horário acabou de ser ocupado. Escolha outro.', fields: {}, values: {}, conflict: { nearest: [{ iso: '2026-11-30T12:00:00.000Z', label: '09:00', date: '2026-11-30' }] } })
    const user = ver(consultas({ semanas: lista }))
    await marcar(user, /Ana/)
    expect(await screen.findByRole('alert')).toHaveTextContent('Esse horário acabou de ser ocupado. Escolha outro.')
    expect(screen.getByRole('button', { name: '09:00 (30/11)' })).toBeInTheDocument()
  })

  test('abrir pelo botão leva o foco ao título do primeiro bloco', async () => {
    const user = ver(consultas(), [thor], { recolhida: true })
    await user.click(screen.getByRole('button', { name: 'Agendar outro horário' }))
    expect(await screen.findByRole('heading', { name: 'Qual serviço?' })).toHaveFocus()
  })

  test('aberta pela pré-seleção ou pela âncora: rola até o Agendar; aberta à toa, não', async () => {
    const alvo = document.body.appendChild(document.createElement('section'))
    alvo.id = 'agendar'
    const a = render(<AgendarCascata slug="loja-a" today="2026-11-25" pets={[thor]} modo="novo" consultas={consultas()} />)
    await servico(/Banho/)
    expect(rolar.mock.contexts).not.toContain(alvo)
    a.unmount()
    render(<AgendarCascata slug="loja-a" today="2026-11-25" pets={[thor]} modo="novo" consultas={consultas()} aberta />)
    await servico(/Banho/)
    expect(rolar.mock.contexts).toContain(alvo)
  })

  test('o bloco que surge logo depois dos serviços rola só o necessário (os serviços continuam à vista)', async () => {
    const user = ver(consultas())
    await user.click(await servico(/Banho/))
    const quem = await screen.findByRole('heading', { name: 'Com quem?' })
    const i = rolar.mock.contexts.lastIndexOf(quem.closest('section'))
    expect(rolar.mock.calls[i]?.[0]).toMatchObject({ block: 'nearest' })
  })
})
