// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { UnitBrief } from '@/server/domain/units/units'
import { AgendarPassos } from '@/app/app/[slug]/(area)/servicos/AgendarPassos'
import type { Consultas, PetDoFluxo } from '@/app/app/[slug]/(area)/agendar/tipos'

const acoes = vi.hoisted(() => ({ marcar: vi.fn(), remarcar: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/app/app/[slug]/(area)/agendar/actions', () => ({ marcarHorario: acoes.marcar, remarcarHorario: acoes.remarcar }))
vi.mock('@/app/app/[slug]/(area)/agendar/consultas', () => ({ servicosDoPet: vi.fn(), profissionaisPara: vi.fn(), semanasLivres: vi.fn() }))

const thor: PetDoFluxo = { id: 'thor', name: 'Thor', typeLabel: 'Cão médio', rangeLabel: '10 a 25 kg', variant: 'DOG_MEDIUM', photoUrl: null, bookable: true }
const rex: PetDoFluxo = { ...thor, id: 'rex', name: 'Rex' }

const banho = { id: 'banho', name: 'Banho', description: null, icon: 'bath' as const, imageUrl: '/banho.jpg', priceCents: 8500, durationMin: 60, durationLabel: '1 h', clubOnly: false, locked: false }
const tosa = { id: 'tosa', name: 'Tosa', description: null, icon: 'scissors' as const, imageUrl: null, priceCents: 5000, durationMin: 90, durationLabel: '1 h 30', clubOnly: false, locked: false }
const ana = { id: 'ana', name: 'Ana', avatarUrl: null }
const bia = { id: 'bia', name: 'Bia', avatarUrl: null }

function consultas(o: Partial<Consultas> = {}): Consultas {
  return {
    servicos: vi.fn(async () => ({ ok: true as const, servicos: [banho, tosa] })),
    unidades: vi.fn(async () => ({ ok: true as const, obrigatoria: false, unidades: [] })),
    profissionais: vi.fn(async () => ({ ok: true as const, profissionais: [ana, bia] })),
    semanas: vi.fn(async () => ({
      ok: true as const,
      dias: [{ date: '2026-11-28', horarios: [{ iso: '2026-11-28T12:00:00.000Z', label: '09:00' }, { iso: '2026-11-28T17:30:00.000Z', label: '14:30' }] }],
      anterior: null,
      proximo: null,
    })),
    ...o,
  }
}

function ver(c: Consultas, pets: PetDoFluxo[] = [thor], extra: Partial<React.ComponentProps<typeof AgendarPassos>> = {}) {
  render(<AgendarPassos slug="loja-a" today="2026-11-25" pets={pets} modo="novo" consultas={c} {...extra} />)
  return userEvent.setup()
}

const servico = (nome: RegExp) => screen.findByRole('checkbox', { name: nome })
const titulo = (nome: string) => screen.queryByRole('heading', { name: nome })
const continuar = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Continuar' }))

beforeEach(() => {
  acoes.marcar.mockReset()
  window.scrollTo = vi.fn()
})

test('com um pet abre nos serviços: grade com foto (ou a arte), preço e tempo; o total vai na barra e Continuar só com escolha', async () => {
  const user = ver(consultas())
  expect(await screen.findByRole('heading', { name: 'Qual serviço?' })).toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'Serviços' })).toBeInTheDocument()
  expect(document.querySelector('img[src="/banho.jpg"]')).not.toBeNull()
  expect(document.querySelectorAll('.af-cl-svcart')).toHaveLength(1)
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 de 4')
  expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull()
  await user.click(await servico(/Banho/))
  await user.click(screen.getByRole('checkbox', { name: /Tosa/ }))
  expect(screen.getByText('Total R$ 135,00 · 2 h 30')).toBeInTheDocument()
})

test('um passo por tela: serviços, profissional, dia e horário, confirmar; voltar mantém as escolhas', async () => {
  const user = ver(consultas())
  await user.click(await servico(/Banho/))
  await continuar(user)
  expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  expect(titulo('Qual serviço?')).toBeNull()
  await user.click(screen.getByRole('button', { name: /Ana/ }))
  expect(document.querySelector('.af-cl-bar__summary')).toHaveTextContent('Ana')
  await continuar(user)
  await user.click(await screen.findByRole('radio', { name: 'sábado, 28 de novembro' }))
  await user.click(await screen.findByRole('button', { name: '14:30' }))
  await continuar(user)
  expect(await screen.findByRole('heading', { name: 'Tudo certo?' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Voltar' }))
  expect(await screen.findByRole('heading', { name: 'Qual horário?' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '14:30' })).toHaveAttribute('aria-pressed', 'true')
})

test('2+ pets: começa no pet; escolhido o pet vêm os serviços dele (pelo porte)', async () => {
  const c = consultas()
  const user = ver(c, [thor, rex])
  expect(titulo('Para qual pet?')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Adicionar pet' })).toHaveAttribute('href', '/loja-a/boas-vindas?novo=1&volta=%2Floja-a%2Fservicos')
  await user.click(screen.getByRole('button', { name: /Rex/ }))
  await continuar(user)
  expect(await servico(/Banho/)).toBeInTheDocument()
  expect(c.servicos).toHaveBeenCalledWith('rex')
})

test('serviço que não é oferecido ao porte do pet: aviso, e o passo de serviços fica', async () => {
  const c = consultas({ servicos: vi.fn(async () => ({ ok: true as const, servicos: [tosa] })) })
  const user = ver(c, [thor, rex], { inicial: { petId: null, serviceIds: [], pedidos: [{ id: 'banho', name: 'Banho' }] } })
  await user.click(screen.getByRole('button', { name: /Rex/ }))
  await continuar(user)
  expect(await screen.findByText('Banho não é oferecido para Rex.')).toBeInTheDocument()
  expect(await servico(/Tosa/)).not.toBeChecked()
})

test('pré-seleção (pet e serviço pelo endereço): abre já no profissional, e com um só profissional vai direto ao dia', async () => {
  const user = ver(consultas(), [thor], { inicial: { petId: 'thor', serviceIds: ['banho'] } })
  expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /Qualquer um/ }))
  await continuar(user)
  expect(await screen.findByRole('heading', { name: 'Qual dia?' })).toBeInTheDocument()
})

test('só um profissional faz o serviço: o passo some e a tela segue ao dia', async () => {
  const user = ver(consultas({ profissionais: vi.fn(async () => ({ ok: true as const, profissionais: [ana] })) }))
  await user.click(await servico(/Banho/))
  await continuar(user)
  expect(await screen.findByRole('heading', { name: 'Qual dia?' })).toBeInTheDocument()
  expect(titulo('Com quem?')).toBeNull()
})

test('horário tomado na confirmação volta ao horário com aviso e sugestões; marcado vira a comemoração', async () => {
  acoes.marcar.mockResolvedValueOnce({
    ok: false,
    message: 'Esse horário acabou de ser ocupado. Escolha outro.',
    fields: {},
    values: {},
    conflict: { nearest: [{ iso: '2026-11-28T18:00:00.000Z', label: '15:00', date: '2026-11-28' }] },
  })
  acoes.marcar.mockResolvedValueOnce({ ok: true, message: null, fields: {}, values: { id: 'h9', status: 'CONFIRMED' } })
  const user = ver(consultas(), [thor], { agenda: <p>Google Agenda aqui</p>, inicial: { petId: 'thor', serviceIds: ['banho'], professionalId: 'ana' } })
  await user.click(await screen.findByRole('radio', { name: 'sábado, 28 de novembro' }))
  await user.click(await screen.findByRole('button', { name: '14:30' }))
  await continuar(user)
  await user.click(await screen.findByRole('button', { name: 'Confirmar horário' }))
  await waitFor(() => expect(acoes.marcar).toHaveBeenCalledTimes(1))
  const fd = acoes.marcar.mock.calls[0]?.[2] as FormData
  expect(fd.get('petId')).toBe('thor')
  expect(fd.getAll('serviceIds')).toEqual(['banho'])
  expect(fd.get('professionalId')).toBe('ana')
  expect(fd.get('startsAt')).toBe('2026-11-28T17:30:00.000Z')
  expect(await screen.findByRole('alert')).toHaveTextContent('Esse horário acabou de ser ocupado.')
  expect(await screen.findByRole('heading', { name: 'Qual horário?' })).toBeInTheDocument()
  expect(titulo('Tudo certo?')).toBeNull()
  await user.click(screen.getByRole('button', { name: '15:00' }))
  await continuar(user)
  await user.click(await screen.findByRole('button', { name: 'Confirmar horário' }))
  const sucesso = await screen.findByRole('heading', { name: 'Horário marcado' })
  expect(within(sucesso.closest('section') as HTMLElement).getByRole('link', { name: 'Ver detalhes' })).toHaveAttribute('href', '/loja-a/horarios/h9')
  expect(screen.getByText('Google Agenda aqui')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Agendar outro horário' }))
  expect(await servico(/Banho/)).not.toBeChecked()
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

test('dias livres numa faixa: › pede a leva seguinte ao servidor', async () => {
  const semanas = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, dias: [{ date: '2026-11-28', horarios: [{ iso: '2026-11-28T12:00:00.000Z', label: '09:00' }] }], anterior: null, proximo: '2026-12-23' })
    .mockResolvedValue({ ok: true, dias: [{ date: '2026-12-23', horarios: [{ iso: '2026-12-23T12:00:00.000Z', label: '09:00' }] }], anterior: '2026-11-25', proximo: null })
  const user = ver(consultas({ semanas }), [thor], { inicial: { petId: 'thor', serviceIds: ['banho'], professionalId: 'ana' } })
  await user.click(await screen.findByRole('button', { name: 'Próximas datas' }))
  expect(await screen.findByRole('radio', { name: 'quarta-feira, 23 de dezembro' })).toBeInTheDocument()
  expect(semanas).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-12-23' }))
  expect(screen.queryByRole('radio', { name: 'sábado, 28 de novembro' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Datas anteriores' }))
  expect(screen.getByRole('radio', { name: 'sábado, 28 de novembro' })).toBeInTheDocument()
  expect(semanas).toHaveBeenCalledTimes(2)
})

test('marcado com "Qualquer um": o foco vai ao título e a comemoração mostra quem foi designado e o total gravado', async () => {
  acoes.marcar.mockResolvedValueOnce({ ok: true, message: null, fields: {}, values: { id: 'h9', status: 'CONFIRMED', professionalName: 'Bia', totalCents: '9000' } })
  Element.prototype.scrollIntoView = vi.fn()
  const user = ver(consultas(), [thor], { inicial: { petId: 'thor', serviceIds: ['banho'], professionalId: null } })
  await user.click(await screen.findByRole('radio', { name: 'sábado, 28 de novembro' }))
  await user.click(await screen.findByRole('button', { name: '14:30' }))
  await continuar(user)
  await user.click(await screen.findByRole('button', { name: 'Confirmar horário' }))
  const t = await screen.findByRole('heading', { name: 'Horário marcado' })
  expect(t).toHaveFocus()
  const linha = (nome: string) => screen.getByText(nome, { selector: 'dt' }).parentElement as HTMLElement
  expect(within(linha('Com')).getByText('Bia')).toBeInTheDocument()
  expect(within(linha('Total')).getByText('R$ 90,00')).toBeInTheDocument()
})

test('seta do teclado em outra página anda a partir do dia em foco, não do dia escolhido na página anterior', async () => {
  const dia = (date: string) => ({ date, horarios: [{ iso: `${date}T12:00:00.000Z`, label: '09:00' }] })
  const semanas = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, dias: [dia('2026-11-28')], anterior: null, proximo: '2026-12-23' })
    .mockResolvedValue({ ok: true, dias: [dia('2026-12-23'), dia('2026-12-24'), dia('2026-12-25')], anterior: '2026-11-25', proximo: null })
  const user = ver(consultas({ semanas }), [thor], { inicial: { petId: 'thor', serviceIds: ['banho'], professionalId: 'ana' } })
  await user.click(await screen.findByRole('radio', { name: 'sábado, 28 de novembro' }))
  await user.click(screen.getByRole('button', { name: 'Próximas datas' }))
  const primeiro = await screen.findByRole('radio', { name: 'quarta-feira, 23 de dezembro' })
  primeiro.focus()
  await user.keyboard('{ArrowRight}')
  expect(screen.getByRole('radio', { name: 'quinta-feira, 24 de dezembro' })).toBeChecked()
})

const batel: UnitBrief = { id: 'batel', name: 'Batel', addressLabel: 'Rua A, 10, Curitiba - PR', phoneLabel: '(41) 99999-0001' }
const agua: UnitBrief = { id: 'agua', name: 'Água Verde', addressLabel: 'Rua B, 20, Curitiba - PR', phoneLabel: null }
const comUnidades = (unidades: UnitBrief[]) => consultas({ unidades: vi.fn(async () => ({ ok: true as const, obrigatoria: true, unidades })) })

test('conta de várias unidades: depois dos serviços vem "Qual unidade?", e a escolhida segue ao profissional e ao envio', async () => {
  const c = comUnidades([batel, agua])
  const user = ver(c, [thor], { inicial: { multi: true } })
  await user.click(await servico(/Banho/))
  await continuar(user)
  expect(await screen.findByRole('heading', { name: 'Qual unidade?' })).toBeInTheDocument()
  expect(screen.getByText('Rua A, 10, Curitiba - PR')).toBeInTheDocument()
  expect(c.profissionais).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: /Água Verde/ }))
  expect(document.querySelector('.af-cl-bar__summary')).toHaveTextContent('Água Verde')
  await continuar(user)
  expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  expect(c.profissionais).toHaveBeenCalledWith(['banho'], 'agua')
})

test('só uma unidade serve os serviços: o passo some e a tela segue ao profissional', async () => {
  const c = comUnidades([agua])
  const user = ver(c, [thor], { inicial: { multi: true } })
  await user.click(await servico(/Banho/))
  await continuar(user)
  expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  expect(titulo('Qual unidade?')).toBeNull()
  expect(c.profissionais).toHaveBeenCalledWith(['banho'], 'agua')
})

test('nenhuma unidade serve: aviso no passo', async () => {
  const user = ver(comUnidades([]), [thor], { inicial: { multi: true } })
  await user.click(await servico(/Banho/))
  await continuar(user)
  expect(await screen.findByText(/Nenhuma unidade faz esses serviços/)).toBeInTheDocument()
})

test('conta de uma unidade: nunca consulta unidades', async () => {
  const c = consultas()
  const user = ver(c)
  await user.click(await servico(/Banho/))
  await continuar(user)
  expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  expect(c.unidades).not.toHaveBeenCalled()
})
