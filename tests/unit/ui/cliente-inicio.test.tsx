// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Inicio } from '@/app/app/[slug]/(area)/_inicio/Inicio'
import { linkSeguro } from '@/app/app/[slug]/(area)/_inicio/Banners'
import { ultimasUnidades } from '@/app/app/[slug]/(area)/_inicio/PremioDoInicio'
import { precoDoServico } from '@/app/app/[slug]/(area)/_inicio/Servicos'
import type { AppointmentView } from '@/server/domain/scheduling/appointments'
import { orderHomePrizes, type CustomerHome, type HomePrize } from '@/server/domain/scheduling/customer-home'
import type { StorefrontService } from '@/server/domain/storefront/storefront'
import { ToastProvider } from '@/ui/components'
import { relativeDayLabel } from '@/ui/format'

const acoes = vi.hoisted(() => ({ resgatar: vi.fn() }))
vi.mock('@/app/app/[slug]/(area)/premios/actions', () => ({ resgatarPremio: acoes.resgatar, cancelarResgate: vi.fn() }))

function horario(o: Partial<AppointmentView> = {}): AppointmentView {
  return {
    id: 'h1',
    status: 'CONFIRMED',
    source: 'APP',
    startsAt: new Date('2026-11-26T17:00:00Z'),
    endsAt: new Date('2026-11-26T18:00:00Z'),
    local: { date: '2026-11-26', start: '14:00', end: '15:00' },
    customer: { id: 'c1', name: 'Marina', phoneLabel: null },
    professional: { id: 'p1', name: 'Ana' },
    pet: { id: 'thor', name: 'Thor', typeLabel: 'Cão médio' },
    items: [{ serviceId: 's1', name: 'Banho', priceCents: 6500, durationMin: 60, variant: 'DOG_MEDIUM' }],
    totalCents: 6500,
    totalDurationMin: 60,
    customerNote: null,
    change: { allowed: true, until: new Date('2026-11-26T15:00:00Z'), untilLabel: '26/11/2026 12:00' },
    createdAt: new Date('2026-11-20T10:00:00Z'),
    createdLabel: '20/11/2026 07:00',
    canceledAt: null,
    canceledLabel: null,
    cancelReason: null,
    completedAt: null,
    completedLabel: null,
    ...o,
  }
}

const pet = (id: string, name: string) => ({ id, customerId: 'c1', name, species: 'DOG' as const, size: 'MEDIUM' as const, variant: 'DOG_MEDIUM' as const, typeLabel: 'Cão médio', rangeLabel: '10 a 25 kg', breed: null, birthMonth: null, ageLabel: null, coat: null, careNotes: null, photoUrl: null, archived: false, createdAt: new Date('2026-01-01T00:00:00Z') })

const banho: StorefrontService = { id: 'banho', name: 'Banho', description: null, icon: 'bath', from: { cents: 5000, varies: true }, durationLabel: '1 h', clubOnly: false }
const spa: StorefrontService = { id: 'spa', name: 'Spa', description: null, icon: 'sparkles', from: { cents: 12000, varies: false }, durationLabel: '2 h', clubOnly: true }

const premio = (id: string, name: string, costPoints: number, stock: number | null = null): HomePrize => ({ id, name, imageUrl: null, costPoints, stock })

function home(o: Partial<CustomerHome> = {}): CustomerHome {
  return { firstName: 'Marina', pets: [pet('thor', 'Thor'), pet('mel', 'Mel')], next: horario(), rebook: null, banners: [], points: null, prizes: [], ...o }
}

const loja = { petNiche: true, services: [banho, spa] }

const ver = (h: CustomerHome, l: { petNiche: boolean; services: StorefrontService[] } = loja) =>
  render(
    <ToastProvider>
      <Inicio slug="a" home={h} storefront={l} today="2026-11-25" />
    </ToastProvider>,
  )

const regiao = (nome: string) => screen.queryByRole('region', { name: nome })

beforeEach(() => acoes.resgatar.mockReset())

describe('cabeçalho', () => {
  test('"Oi, Marina"; com Fidelidade, a pílula de pontos leva a Prêmios', () => {
    const a = ver(home())
    expect(screen.getByRole('heading', { level: 2, name: 'Oi, Marina' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /pontos?$/ })).toBeNull()
    a.unmount()
    ver(home({ points: 120 }))
    expect(screen.getByRole('link', { name: '120 pontos' })).toHaveAttribute('href', '/a/premios')
  })
})

describe('blocos que só aparecem com o que mostrar', () => {
  test('sem banners, prêmios, horário, pets nem serviços: só a saudação', () => {
    ver(home({ next: null, pets: [] }), { petNiche: false, services: [] })
    expect(regiao('Novidades da loja')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Prêmios' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Seu próximo horário' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Seus pets' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Agende um serviço' })).toBeNull()
  })

  test('na ordem: banners, prêmios, próximo horário, pets, serviços', () => {
    const { container } = ver(
      home({
        points: 50,
        prizes: [premio('p1', 'Laço', 30)],
        banners: [{ id: 'b1', title: 'Dia do banho', imageUrl: '/b1.png', linkUrl: null }],
      }),
    )
    const ordem = Array.from(container.querySelectorAll('.af-cl-home > *')).map((el) => el.getAttribute('aria-label') ?? el.querySelector('h2')?.textContent)
    expect(ordem).toEqual(['Oi, Marina', 'Novidades da loja', 'Prêmios', 'Seu próximo horário', 'Seus pets', 'Agende um serviço'])
  })

  test('Fidelidade ligada sem prêmio visível: sem o bloco de prêmios (a pílula fica)', () => {
    ver(home({ points: 10, prizes: [] }))
    expect(screen.queryByRole('heading', { name: 'Prêmios' })).toBeNull()
    expect(screen.getByRole('link', { name: '10 pontos' })).toBeInTheDocument()
  })
})

describe('banners', () => {
  const banners = [
    { id: 'b1', title: 'Dia do banho', imageUrl: '/b1.png', linkUrl: 'https://exemplo.com/oferta' },
    { id: 'b2', title: 'Clube', imageUrl: '/b2.png', linkUrl: '/premios' },
    { id: 'b3', title: 'Sem link', imageUrl: '/b3.png', linkUrl: 'javascript:alert(1)' },
  ]

  test('carrossel acessível, com o link certo em cada banner', () => {
    ver(home({ banners }))
    const r = regiao('Novidades da loja')
    expect(r).toHaveAttribute('aria-roledescription', 'carrossel')
    const itens = within(r as HTMLElement).getAllByRole('group').filter((g) => g.getAttribute('aria-roledescription') === 'item')
    expect(itens.map((i) => i.getAttribute('aria-label'))).toEqual(['1 de 3: Dia do banho', '2 de 3: Clube', '3 de 3: Sem link'])
    const externo = screen.getByRole('link', { name: 'Dia do banho' })
    expect(externo).toHaveAttribute('href', 'https://exemplo.com/oferta')
    expect(externo).toHaveAttribute('target', '_blank')
    expect(externo).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByRole('link', { name: 'Clube' })).toHaveAttribute('href', '/a/premios')
    expect(screen.getByRole('link', { name: 'Clube' })).not.toHaveAttribute('target')
    expect(screen.getByRole('img', { name: 'Sem link' }).closest('a')).toBeNull()
  })

  test('linkSeguro: caminho da loja ganha o endereço dela; /<slug>/... fica; o resto não vira link', () => {
    expect(linkSeguro('a', '/servicos')).toEqual({ href: '/a/servicos', externo: false })
    expect(linkSeguro('a', '/loja')).toEqual({ href: '/a/loja', externo: false })
    expect(linkSeguro('a', '/a/premios')).toEqual({ href: '/a/premios', externo: false })
    expect(linkSeguro('a', '/a')).toEqual({ href: '/a', externo: false })
    expect(linkSeguro('a', '/banho_e_tosa')).toEqual({ href: '/a/banho_e_tosa', externo: false })
    expect(linkSeguro('a', '/b/premios')).toEqual({ href: '/a/b/premios', externo: false })
    expect(linkSeguro('a', 'https://exemplo.com/x')).toEqual({ href: 'https://exemplo.com/x', externo: true })
    for (const ruim of ['//evil.example', 'http://exemplo.com', 'javascript:alert(1)', '/a?x=1', '/../x', 'premios', '/Loja', 'https://', null]) {
      expect(linkSeguro('a', ruim), String(ruim)).toBeNull()
    }
  })
})

describe('prêmios', () => {
  test('cartões com custo, barra do saldo, "Faltam X pontos" e "Últimas unidades"', () => {
    ver(home({ points: 40, prizes: [premio('p1', 'Laço', 30, 2), premio('p2', 'Mochila', 100)] }))
    const r = regiao('Prêmios') as HTMLElement
    expect(r).toHaveAttribute('aria-roledescription', 'carrossel')
    expect(screen.getByRole('link', { name: 'Ver tudo: Prêmios' })).toHaveAttribute('href', '/a/premios')
    const [laco, mochila] = within(r).getAllByRole('article')
    expect(within(laco as HTMLElement).getByText('Últimas unidades')).toBeInTheDocument()
    expect(within(laco as HTMLElement).getByRole('button', { name: 'Resgatar' })).toBeInTheDocument()
    expect(within(laco as HTMLElement).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30')
    expect(within(mochila as HTMLElement).queryByRole('button', { name: 'Resgatar' })).toBeNull()
    expect(within(mochila as HTMLElement).getByText('Faltam 60 pontos')).toBeInTheDocument()
    expect(within(mochila as HTMLElement).getByRole('progressbar')).toHaveAttribute('aria-valuetext', '40 pontos de 100 pontos')
    expect(within(mochila as HTMLElement).queryByText('Últimas unidades')).toBeNull()
  })

  test('Resgatar abre a confirmação e usa a mesma ação da tela Prêmios, com custo esperado e chave', async () => {
    acoes.resgatar.mockResolvedValue({ ok: true, message: 'Resgate pedido. Retire no balcão.', fields: {}, values: {} })
    ver(home({ points: 120, prizes: [premio('p1', 'Laço', 50)] }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Resgatar' }))
    const dialogo = screen.getByRole('dialog', { name: 'Resgatar prêmio' })
    expect(within(dialogo).getByText('Resgatar Laço por 50 pontos? Seu saldo fica em 70 pontos.')).toBeInTheDocument()
    await user.click(within(dialogo).getByRole('button', { name: 'Resgatar' }))
    await waitFor(() => expect(acoes.resgatar).toHaveBeenCalledTimes(1))
    const [slug, , fd] = acoes.resgatar.mock.calls[0] as [string, unknown, FormData]
    expect(slug).toBe('a')
    expect(fd.get('prizeId')).toBe('p1')
    expect(fd.get('expectedCostPoints')).toBe('50')
    expect(String(fd.get('key'))).toMatch(/^[0-9a-f-]{36}$/)
    expect(await screen.findByText('Resgate pedido. Retire no balcão.')).toBeInTheDocument()
  })

  test('ordem: os que o saldo paga primeiro, depois do mais barato; empate fica na ordem da loja', () => {
    const lista = [premio('a', 'A', 300), premio('b', 'B', 50), premio('c', 'C', 100), premio('d', 'D', 200), premio('e', 'E', 100)]
    expect(orderHomePrizes(lista, 120).map((p) => p.id)).toEqual(['b', 'c', 'e', 'd', 'a'])
    expect(orderHomePrizes(lista, 0).map((p) => p.id)).toEqual(['b', 'c', 'e', 'd', 'a'])
    expect(orderHomePrizes([premio('x', 'X', 500), premio('y', 'Y', 10)], 500).map((p) => p.id)).toEqual(['y', 'x'])
    expect(orderHomePrizes([premio('x', 'X', 10), premio('y', 'Y', 600)], 600).map((p) => p.id)).toEqual(['x', 'y'])
  })

  test('selo "Últimas unidades" só de 1 a 3', () => {
    expect([null, 0, 1, 3, 4].map(ultimasUnidades)).toEqual([false, false, true, true, false])
  })
})

describe('próximo horário', () => {
  test('pet, "Amanhã", hora, serviços e profissional; o cartão leva ao detalhe e "Ver todos" aos horários', () => {
    ver(home())
    expect(screen.getByRole('heading', { name: 'Thor' })).toBeInTheDocument()
    expect(screen.getByText('Amanhã')).toBeInTheDocument()
    expect(screen.getByText('14:00')).toHaveClass('af-tabular')
    expect(screen.getByText('Banho · com Ana')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver detalhes' })).toHaveAttribute('href', '/a/horarios/h1')
    expect(screen.getByRole('link', { name: 'Ver todos: Seu próximo horário' })).toHaveAttribute('href', '/a/horarios')
    expect(screen.queryByRole('link', { name: 'Remarcar' })).toBeNull()
    expect(screen.queryByText('Aguardando a loja confirmar')).toBeNull()
  })

  test('pendente mostra o selo; sem pet (loja sem nicho) o título são os serviços', () => {
    const a = ver(home({ next: horario({ status: 'PENDING' }) }))
    expect(screen.getByText('Aguardando a loja confirmar')).toBeInTheDocument()
    a.unmount()
    ver(home({ next: horario({ pet: null }) }), { petNiche: false, services: [] })
    expect(screen.getByRole('heading', { name: 'Banho' })).toBeInTheDocument()
    expect(screen.getByText('com Ana')).toBeInTheDocument()
  })
})

describe('seus pets', () => {
  test('carrossel: cada pet leva à ficha, "Adicionar" ao quiz e "Ver todos" a Meus pets; loja sem nicho não mostra', () => {
    const a = ver(home())
    expect(regiao('Seus pets')).toHaveAttribute('aria-roledescription', 'carrossel')
    expect(screen.getByRole('link', { name: 'Thor' })).toHaveAttribute('href', '/a/pets/thor')
    expect(screen.getByRole('link', { name: 'Adicionar pet' })).toHaveAttribute('href', '/a/boas-vindas?novo=1')
    expect(screen.getByRole('link', { name: 'Ver todos: Seus pets' })).toHaveAttribute('href', '/a/pets')
    a.unmount()
    ver(home(), { petNiche: false, services: [banho] })
    expect(screen.queryByRole('heading', { name: 'Seus pets' })).toBeNull()
  })
})

describe('serviços', () => {
  test('um cartão por serviço, que abre o Agendar com ele escolhido; preço "a partir de" e selo do Clube', () => {
    ver(home())
    const secao = screen.getByRole('heading', { name: 'Agende um serviço' }).closest('section') as HTMLElement
    const links = within(secao).getAllByRole('link')
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/a/agendar?servicos=banho', '/a/agendar?servicos=spa'])
    expect(links[0]).toHaveTextContent('a partir de R$ 50,00')
    expect(links[0]).toHaveTextContent('Agendar')
    expect(links[1]).toHaveTextContent('Clube')
    expect(links[1]).toHaveTextContent('R$ 120,00')
    expect(links[1]).not.toHaveTextContent('a partir de')
  })

  test('"De novo" vem primeiro, com a consulta da sugestão', () => {
    ver(home({ rebook: { petId: 'thor', petName: 'Thor', serviceIds: ['s1'], serviceNames: ['Banho'], professionalId: 'p1', professionalName: 'Ana', query: '?pet=thor&servicos=s1&profissional=p1' } }))
    const secao = screen.getByRole('heading', { name: 'Agende um serviço' }).closest('section') as HTMLElement
    const [primeiro] = within(secao).getAllByRole('link')
    expect(primeiro).toHaveAccessibleName('De novo: Banho para Thor com Ana')
    expect(primeiro).toHaveAttribute('href', '/a/agendar?pet=thor&servicos=s1&profissional=p1')
  })

  test('sem profissional na sugestão: "com qualquer profissional"; só a sugestão já mostra o bloco', () => {
    ver(home({ rebook: { petId: null, petName: null, serviceIds: ['s1'], serviceNames: ['Banho', 'Tosa'], professionalId: null, professionalName: null, query: '?servicos=s1' } }), { petNiche: false, services: [] })
    expect(screen.getByRole('link', { name: 'De novo: Banho e Tosa com qualquer profissional' })).toHaveAttribute('href', '/a/agendar?servicos=s1')
  })

  test('precoDoServico', () => {
    expect(precoDoServico(null)).toBeNull()
    expect(precoDoServico({ cents: 5000, varies: false })).toBe('R$ 50,00')
    expect(precoDoServico({ cents: 5000, varies: true })).toBe('a partir de R$ 50,00')
  })
})

test('relativeDayLabel', () => {
  expect(relativeDayLabel('2026-11-25', '2026-11-25')).toBe('Hoje')
  expect(relativeDayLabel('2026-11-26', '2026-11-25')).toBe('Amanhã')
  expect(relativeDayLabel('2026-11-28', '2026-11-25')).toBe('sáb., 28 de nov.')
})
