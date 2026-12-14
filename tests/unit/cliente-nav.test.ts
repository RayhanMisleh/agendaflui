import { clienteImersivo, clienteNav, maisItems } from '@/ui/shells/cliente-nav'

const ativos = (path: string, store = true) => clienteNav('a-loja', { store }, path).filter((i) => i.active).map((i) => i.label)

describe('clienteNav', () => {
  test('quatro itens: Início, Serviços, Loja e Mais', () => {
    const itens = clienteNav('a-loja', { store: true }, '/a-loja')
    expect(itens.map((i) => i.label)).toEqual(['Início', 'Serviços', 'Loja', 'Mais'])
    expect(itens.map((i) => i.href)).toEqual(['/a-loja', '/a-loja/servicos', '/a-loja/loja', '/a-loja/mais'])
    for (const i of itens) expect((i.shortLabel ?? '').length).toBeLessThanOrEqual(8)
  })

  test('Loja some com o módulo desligado', () => {
    expect(clienteNav('a-loja', { store: false }, '/a-loja').map((i) => i.label)).toEqual(['Início', 'Serviços', 'Mais'])
  })

  test('Início só ativo em /a-loja; Loja na loja e nas subpáginas', () => {
    expect(ativos('/a-loja')).toEqual(['Início'])
    expect(ativos('/a-loja/loja')).toEqual(['Loja'])
    expect(ativos('/a-loja/loja/pedidos/abc')).toEqual(['Loja'])
  })

  test.each(['/a-loja/servicos', '/a-loja/servicos?pet=x', '/a-loja/agendar'])('Serviços fica ativo em %s (a tela e os passos dela)', (p) => {
    expect(ativos(p.split('?')[0] ?? p)).toEqual(['Serviços'])
  })

  test.each(['/a-loja/mais', '/a-loja/horarios', '/a-loja/horarios/abc', '/a-loja/pets/x', '/a-loja/premios', '/a-loja/premios/extrato', '/a-loja/mais/excluir'])(
    'Mais fica ativo em %s',
    (p) => {
      expect(ativos(p)).toEqual(['Mais'])
    },
  )

  test('no quiz de boas-vindas nenhum item fica ativo', () => {
    expect(ativos('/a-loja/boas-vindas')).toEqual([])
  })

  test('com a Loja desligada, a rota da loja conta como Mais (ela mostra o aviso de módulo desligado)', () => {
    expect(ativos('/a-loja/loja', false)).toEqual(['Mais'])
  })

  test('um slug que começa igual não ativa o item de outra loja', () => {
    expect(ativos('/a-loja-nova/horarios')).toEqual([])
    expect(ativos('/a-loja-nova')).toEqual([])
  })
})

describe('maisItems', () => {
  test('menu único: Histórico de horários (abre em Anteriores), Minha conta e Suporte em outra aba', () => {
    const itens = maisItems('a-loja', { lojas: false, equipe: false })
    expect(itens.map((x) => x.label)).toEqual(['Histórico de horários', 'Minha conta', 'Suporte'])
    expect(itens.map((x) => x.href)).toEqual(['/a-loja/horarios?ver=anteriores', '/conta', 'https://agendaflui.com.br/#duvidas'])
    expect(itens.map((x) => Boolean(x.external))).toEqual([false, false, true])
  })

  test('Trocar de loja só com 2+ lojas; Abrir painel só para a equipe; Suporte fica por último', () => {
    expect(maisItems('a-loja', { lojas: true, equipe: false }).map((x) => x.label)).toEqual(['Histórico de horários', 'Minha conta', 'Trocar de loja', 'Suporte'])
    expect(maisItems('a-loja', { lojas: true, equipe: true }).map((x) => x.label)).toEqual(['Histórico de horários', 'Minha conta', 'Trocar de loja', 'Abrir painel', 'Suporte'])
  })
})

describe('clienteImersivo', () => {
  test.each([
    ['/a-loja/boas-vindas', true],
    ['/a-loja/boas-vindas/x', true],
    ['/a-loja/agendar', false],
    ['/a-loja/servicos', false],
    ['/a-loja/horarios/abc/remarcar', false],
    ['/a-loja', false],
    ['/a-loja/horarios', false],
    ['/a-loja/horarios/abc', false],
    ['/a-loja/pets', false],
    ['/a-loja/agendarx', false],
  ])('%s → %s', (path, esperado) => {
    expect(clienteImersivo('a-loja', path)).toBe(esperado)
  })
})
