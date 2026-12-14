// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import { ClienteForaDaMoldura, ClientePagina, ClienteShell, ClienteSkeleton } from '@/ui/shells'

const rota = vi.hoisted(() => ({ path: '/loja-a/horarios', refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ usePathname: () => rota.path, useRouter: () => ({ refresh: rota.refresh }) }))

const loja = { name: 'Focinho Feliz', logoUrl: null, symbolUrl: null, slug: 'loja-a' }

function ver(o: { shop?: boolean; person?: { name: string } | null; path?: string } = {}) {
  rota.path = o.path ?? '/loja-a/horarios'
  return render(
    <ClienteShell store={loja} shop={o.shop ?? true} person={o.person === undefined ? { name: 'Marina Souza' } : o.person}>
      <ClientePagina title="Meus horários">
        <p>Conteúdo</p>
      </ClientePagina>
    </ClienteShell>,
  )
}

describe('ClienteShell (a moldura do layout)', () => {
  test('a moldura não desenha título: o h1 é da página, dentro do main', () => {
    ver()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    const main = screen.getByRole('main')
    expect(within(main).getByRole('heading', { level: 1, name: 'Meus horários' })).toBeInTheDocument()
    expect(within(main).getByText('Conteúdo')).toBeInTheDocument()
  })

  test('sem página dentro, a moldura sozinha não tem título', () => {
    render(
      <ClienteShell store={loja} shop person={{ name: 'Marina Souza' }}>
        <p>Só o miolo</p>
      </ClienteShell>,
    )
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    expect(within(screen.getByRole('main')).getByText('Só o miolo')).toBeInTheDocument()
  })

  test('menu de quatro itens; em Horários (que mora no Mais) o Mais fica marcado, e o avatar leva a Mais', () => {
    ver()
    const navs = screen.getAllByRole('navigation', { name: 'Principal' })
    expect(navs).toHaveLength(2)
    for (const nav of navs) {
      expect(within(nav).getAllByRole('link').map((l) => l.textContent)).toEqual(['Início', 'Serviços', 'Loja', 'Mais'])
      expect(within(nav).getByRole('link', { name: 'Mais' })).toHaveAttribute('aria-current', 'page')
      expect(within(nav).getByRole('link', { name: 'Início' })).not.toHaveAttribute('aria-current')
      expect(within(nav).getByRole('link', { name: 'Loja' })).toHaveAttribute('href', '/loja-a/loja')
      expect(within(nav).getByRole('link', { name: 'Serviços' })).toHaveAttribute('href', '/loja-a/servicos')
    }
    expect(screen.getByRole('link', { name: 'Mais opções e Minha conta' })).toHaveAttribute('href', '/loja-a/mais')
  })

  test('sem o módulo Loja não há o item Loja', () => {
    ver({ shop: false })
    expect(screen.queryByRole('link', { name: 'Loja' })).toBeNull()
  })

  test('a tela de sucesso do agendamento mostra a navegação da base', () => {
    ver({ path: '/loja-a/agendar/feito/abc' })
    expect(screen.getAllByRole('navigation', { name: 'Principal' })).toHaveLength(2)
    expect(screen.getByRole('main')).not.toHaveClass('af-cl-main--immersive')
  })

  test('o nome da loja leva ao início', () => {
    ver()
    expect(screen.getByRole('link', { name: 'Focinho Feliz' })).toHaveAttribute('href', '/loja-a')
  })

  test('tela de fluxo (boas-vindas): some a navegação da base e o main fica imersivo', () => {
    ver({ path: '/loja-a/boas-vindas' })
    expect(screen.getAllByRole('navigation', { name: 'Principal' })).toHaveLength(1)
    expect(screen.getByRole('main')).toHaveClass('af-cl-main--immersive')
  })

  test('tela comum tem a navegação da base e o main sem a marca de fluxo', () => {
    ver({ path: '/loja-a/pets' })
    expect(screen.getAllByRole('navigation', { name: 'Principal' })).toHaveLength(2)
    expect(screen.getByRole('main')).not.toHaveClass('af-cl-main--immersive')
  })

  test('a mesma moldura segue montada quando só a rota muda (o menu não remonta)', () => {
    const { rerender } = ver({ path: '/loja-a/horarios' })
    const marca = screen.getByRole('link', { name: 'Focinho Feliz' })
    const nav = screen.getAllByRole('navigation', { name: 'Principal' })[0]
    rota.path = '/loja-a/loja'
    rerender(
      <ClienteShell store={loja} shop person={{ name: 'Marina Souza' }}>
        <ClientePagina title="Loja">
          <p>Outro</p>
        </ClientePagina>
      </ClienteShell>,
    )
    expect(screen.getByRole('link', { name: 'Focinho Feliz' })).toBe(marca)
    expect(screen.getAllByRole('navigation', { name: 'Principal' })[0]).toBe(nav)
    expect(within(nav as HTMLElement).getByRole('link', { name: 'Loja' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('ClienteForaDaMoldura (a página pública)', () => {
  beforeEach(() => rota.refresh.mockReset())

  test('fora da moldura desenha a página e não pede nada', () => {
    render(
      <ClienteForaDaMoldura>
        <main id="conteudo">Página da loja</main>
      </ClienteForaDaMoldura>,
    )
    expect(screen.getByText('Página da loja')).toBeInTheDocument()
    expect(rota.refresh).not.toHaveBeenCalled()
  })

  test('caída dentro da moldura (cliente desativado no meio do uso): não desenha um segundo main e pede a página de novo', () => {
    render(
      <ClienteShell store={loja} shop person={{ name: 'Marina Souza' }}>
        <ClienteForaDaMoldura>
          <main id="conteudo">Página da loja</main>
        </ClienteForaDaMoldura>
      </ClienteShell>,
    )
    expect(screen.queryByText('Página da loja')).toBeNull()
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(rota.refresh).toHaveBeenCalledTimes(1)
  })
})

describe('ClientePagina (o miolo)', () => {
  test('um só h1; hideTitle o deixa só para o leitor de tela', () => {
    render(
      <ClientePagina title="Início" hideTitle>
        <p>x</p>
      </ClientePagina>,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Início' })).toHaveClass('af-sr')
  })

  test('voltar, ações e "feito com Agenda Flui" ficam no miolo', () => {
    render(
      <ClientePagina title="Pedido" back={{ href: '/loja-a/loja', label: 'Loja' }} actions={<button type="button">Ação</button>}>
        <p>x</p>
      </ClientePagina>,
    )
    expect(screen.getByRole('link', { name: 'Loja' })).toHaveAttribute('href', '/loja-a/loja')
    expect(screen.getByRole('button', { name: 'Ação' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Feito com Agenda Flui' })).toHaveAttribute('href', 'https://agendaflui.com.br')
  })
})

test.each(['inicio', 'lista', 'detalhe', 'fluxo', 'perfil', 'vitrine', 'produto', 'pets', 'premios', 'quiz'] as const)('ClienteSkeleton %s é só o miolo: anuncia carregamento e não desenha menu nem barra', (variant) => {
  const { container } = render(<ClienteSkeleton variant={variant} />)
  expect(screen.getByRole('status')).toHaveTextContent('Carregando')
  expect(container.querySelector('.af-cl-shell, .af-cl-top, .af-cl-nav, nav, header')).toBeNull()
  expect(container.querySelectorAll('.af-skel').length).toBeGreaterThan(3)
})
