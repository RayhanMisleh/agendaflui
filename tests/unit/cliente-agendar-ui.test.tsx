// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgendarCascata } from '@/app/app/[slug]/(area)/agendar/AgendarCascata'
import type { Consultas } from '@/app/app/[slug]/(area)/agendar/tipos'

const acoes = vi.hoisted(() => ({ marcar: vi.fn(), remarcar: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/app/app/[slug]/(area)/agendar/actions', () => ({ marcarHorario: acoes.marcar, remarcarHorario: acoes.remarcar }))
vi.mock('@/app/app/[slug]/(area)/agendar/consultas', () => ({ servicosDoPet: vi.fn(), profissionaisPara: vi.fn(), semanasLivres: vi.fn() }))


const banho = { id: 'banho', name: 'Banho', description: 'Banho com secagem', icon: 'bath' as const, imageUrl: '/banho.jpg', priceCents: 8500, durationMin: 60, durationLabel: '1 h', clubOnly: false, locked: false }
const tosa = { id: 'tosa', name: 'Tosa', description: null, icon: 'scissors' as const, imageUrl: null, priceCents: 5000, durationMin: 90, durationLabel: '1 h 30', clubOnly: false, locked: false }

function consultas(o: Partial<Consultas> = {}): Consultas {
  return {
    servicos: vi.fn(async () => ({ ok: true as const, servicos: [banho, tosa] })),
    unidades: vi.fn(async () => ({ ok: true as const, obrigatoria: false, unidades: [] })),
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

const remarcacao = { id: 'h1', petId: 'thor', petName: 'Thor', serviceIds: ['banho'], services: [{ name: 'Banho', priceCents: 8500 }], totalCents: 8500, professionalId: 'ana', professionalName: 'Ana', unit: null }

function ver(c: Consultas, extra: Partial<React.ComponentProps<typeof AgendarCascata>> = {}) {
  render(<AgendarCascata slug="loja-a" today="2026-11-25" remarcacao={remarcacao} consultas={c} {...extra} />)
  return userEvent.setup()
}

const titulo = (nome: string) => screen.queryByRole('heading', { name: nome })

beforeEach(() => {
  acoes.remarcar.mockReset()
  window.scrollTo = vi.fn()
  Element.prototype.scrollIntoView = vi.fn()
})

test('o Remarcar abre no dia (o profissional é o do horário) e não mostra pet nem serviços', async () => {
  ver(consultas())
  expect(await screen.findByRole('heading', { name: 'Qual dia?' })).toBeInTheDocument()
  expect(titulo('Para qual pet?')).toBeNull()
  expect(titulo('Qual serviço?')).toBeNull()
  expect(consultas().servicos).not.toHaveBeenCalled()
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
  ver(c)
  expect(await screen.findByRole('heading', { name: 'Com quem?' })).toBeInTheDocument()
  expect(await screen.findByText('Ana não atende mais este serviço. Escolha outro profissional.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Bia/ })).toHaveAttribute('aria-pressed', 'false')
  expect(titulo('Qual serviço?')).toBeNull()
})

test('remarcar leva o pedido certo; horário tomado volta ao horário com aviso e sugestões; remarcado vira a comemoração com "Voltar ao início"', async () => {
  acoes.remarcar.mockResolvedValueOnce({
    ok: false,
    message: 'Esse horário acabou de ser ocupado. Escolha outro.',
    fields: {},
    values: {},
    conflict: { nearest: [{ iso: '2026-11-28T18:00:00.000Z', label: '15:00', date: '2026-11-28' }] },
  })
  acoes.remarcar.mockResolvedValueOnce({ ok: true, message: null, fields: {}, values: { id: 'h1', status: 'CONFIRMED' } })
  const user = ver(consultas(), { agenda: <p>Google Agenda aqui</p> })
  await user.click(await screen.findByRole('radio', { name: 'sábado, 28 de novembro' }))
  await user.click(await screen.findByRole('button', { name: '14:30' }))
  expect(screen.queryByText('Deixar um recado para a loja')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Remarcar para este horário' }))
  await waitFor(() => expect(acoes.remarcar).toHaveBeenCalledTimes(1))
  const fd = acoes.remarcar.mock.calls[0]?.[2] as FormData
  expect(fd.get('appointmentId')).toBe('h1')
  expect(fd.get('professionalId')).toBe('ana')
  expect(fd.get('startsAt')).toBe('2026-11-28T17:30:00.000Z')
  expect(await screen.findByRole('alert')).toHaveTextContent('Esse horário acabou de ser ocupado. Escolha outro.')
  expect(titulo('Confirmar remarcação')).toBeNull()
  await user.click(screen.getByRole('button', { name: '15:00' }))
  await user.click(screen.getByRole('button', { name: 'Remarcar para este horário' }))
  await waitFor(() => expect(acoes.remarcar).toHaveBeenCalledTimes(2))
  expect((acoes.remarcar.mock.calls[1]?.[2] as FormData).get('startsAt')).toBe('2026-11-28T18:00:00.000Z')
  expect(await screen.findByRole('heading', { name: 'Horário remarcado' })).toBeInTheDocument()
  expect(screen.getByText('Google Agenda aqui')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Ver detalhes' })).toHaveAttribute('href', '/loja-a/horarios/h1')
  expect(screen.getByRole('link', { name: 'Voltar ao início' })).toHaveAttribute('href', '/loja-a')
  expect(screen.queryByRole('button', { name: 'Agendar outro horário' })).toBeNull()
})

test('› pede a leva seguinte ao servidor', async () => {
  const semanas = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, dias: [{ date: '2026-11-28', horarios: [{ iso: '2026-11-28T12:00:00.000Z', label: '09:00' }] }], anterior: null, proximo: '2026-12-23' })
    .mockResolvedValue({ ok: true, dias: [{ date: '2026-12-23', horarios: [{ iso: '2026-12-23T12:00:00.000Z', label: '09:00' }] }], anterior: '2026-11-25', proximo: null })
  const user = ver(consultas({ semanas }))
  await user.click(await screen.findByRole('button', { name: 'Próximas datas' }))
  expect(await screen.findByRole('radio', { name: 'quarta-feira, 23 de dezembro' })).toBeInTheDocument()
  expect(semanas).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-12-23', rescheduling: 'h1' }))
})

test('horário tomado que era o último do dia: o aviso e as sugestões continuam na tela', async () => {
  const lista = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, dias: [{ date: '2026-11-28', horarios: [{ iso: '2026-11-28T17:30:00.000Z', label: '14:30' }] }], anterior: null, proximo: null })
    .mockResolvedValue({ ok: true, dias: [{ date: '2026-11-28', horarios: [] }], anterior: null, proximo: null })
  acoes.remarcar.mockResolvedValueOnce({ ok: false, message: 'Esse horário acabou de ser ocupado. Escolha outro.', fields: {}, values: {}, conflict: { nearest: [{ iso: '2026-11-30T12:00:00.000Z', label: '09:00', date: '2026-11-30' }] } })
  const user = ver(consultas({ semanas: lista }))
  await user.click(await screen.findByRole('radio', { name: 'sábado, 28 de novembro' }))
  await user.click(await screen.findByRole('button', { name: '14:30' }))
  await user.click(screen.getByRole('button', { name: 'Remarcar para este horário' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Esse horário acabou de ser ocupado. Escolha outro.')
  expect(screen.getByRole('button', { name: '09:00 (30/11)' })).toBeInTheDocument()
})

const dia = (date: string, label = '09:00') => ({ date, horarios: [{ iso: `${date}T12:00:00.000Z`, label }] })
const porLeva = () =>
  vi.fn(async (q: { from: string }) =>
    q.from === '2026-11-25'
      ? { ok: true as const, dias: [dia('2026-11-28')], anterior: null, proximo: '2026-12-23' }
      : { ok: true as const, dias: [dia('2026-12-23')], anterior: '2026-11-25', proximo: null },
  )

test('dia escolhido na segunda leva: a rodada nova segue lendo até ele, mostra a página dele e ‹ volta sem nova consulta; sugestão de dia da leva anterior leva à página dele', async () => {
  acoes.remarcar.mockResolvedValueOnce({ ok: false, message: 'Esse horário acabou de ser ocupado. Escolha outro.', fields: {}, values: {}, conflict: { nearest: [{ iso: '2026-11-28T12:00:00.000Z', label: '09:00', date: '2026-11-28' }] } })
  const semanas = porLeva()
  const user = ver(consultas({ semanas }))
  await user.click(await screen.findByRole('button', { name: 'Próximas datas' }))
  await user.click(await screen.findByRole('radio', { name: 'quarta-feira, 23 de dezembro' }))
  await user.click(await screen.findByRole('button', { name: '09:00' }))
  await user.click(screen.getByRole('button', { name: 'Remarcar para este horário' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('acabou de ser ocupado')
  // Recomeçou da primeira consulta, mas o dia 23/12 segue marcado e visível (leu a segunda leva).
  const marcado = await screen.findByRole('radio', { name: 'quarta-feira, 23 de dezembro' })
  expect(marcado).toBeChecked()
  const chamadas = semanas.mock.calls.length
  await user.click(screen.getByRole('button', { name: 'Datas anteriores' }))
  expect(screen.getByRole('radio', { name: 'sábado, 28 de novembro' })).toBeInTheDocument()
  expect(semanas).toHaveBeenCalledTimes(chamadas)
  // Volta ao 23/12 e aceita a sugestão do dia 28/11: o calendário vai para a página do 28.
  await user.click(screen.getByRole('button', { name: 'Próximas datas' }))
  expect(screen.getByRole('radio', { name: 'quarta-feira, 23 de dezembro' })).toBeChecked()
  await user.click(screen.getByRole('button', { name: '09:00 (28/11)' }))
  expect(await screen.findByRole('radio', { name: 'sábado, 28 de novembro' })).toBeChecked()
  expect(screen.queryByRole('radio', { name: 'quarta-feira, 23 de dezembro' })).toBeNull()
})

test('última página sem dia livre: o aviso manda às datas anteriores, não às próximas', async () => {
  const semanas = vi.fn(async (q: { from: string }) =>
    q.from === '2026-11-25'
      ? { ok: true as const, dias: [dia('2026-11-28')], anterior: null, proximo: '2026-12-23' }
      : { ok: true as const, dias: [{ date: '2026-12-23', horarios: [] }], anterior: '2026-11-25', proximo: null },
  )
  const user = ver(consultas({ semanas }))
  await user.click(await screen.findByRole('button', { name: 'Próximas datas' }))
  expect(await screen.findByText(/Veja as datas anteriores/)).toBeInTheDocument()
  expect(screen.queryByText(/Veja as próximas datas/)).toBeNull()
})

test('o foco do teclado fica na seta durante a busca e vai ao dia ao chegar à última página', async () => {
  let solta: () => void = () => {}
  const semanas = vi.fn(async (q: { from: string }) => {
    if (q.from === '2026-11-25') return { ok: true as const, dias: [dia('2026-11-28')], anterior: null, proximo: '2026-12-23' }
    await new Promise<void>((r) => (solta = r))
    return { ok: true as const, dias: [dia('2026-12-23')], anterior: '2026-11-25', proximo: null }
  })
  const user = ver(consultas({ semanas }))
  const proximas = await screen.findByRole('button', { name: 'Próximas datas' })
  proximas.focus()
  await user.keyboard('{Enter}')
  expect(proximas).toHaveFocus()
  expect(proximas).toHaveAttribute('aria-disabled', 'true')
  solta()
  const anteriores = await screen.findByRole('button', { name: 'Datas anteriores' })
  await waitFor(() => expect(anteriores).toHaveFocus())
})
