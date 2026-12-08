import { clienteImersivo, clienteNav, maisItems } from '@/ui/shells/cliente-nav'

const ativos = (path: string, store = true) => clienteNav('a-loja', { store }, path).filter((i) => i.active).map((i) => i.label)

describe('clienteNav', () => {
  test('três itens: Início, Loja e Mais', () => {
    const itens = clienteNav('a-loja', { store: true }, '/a-loja')
    expect(itens.map((i) => i.label)).toEqual(['Início', 'Loja', 'Mais'])
    expect(itens.map((i) => i.href)).toEqual(['/a-loja', '/a-loja/loja', '/a-loja/mais'])
    for (const i of itens) expect((i.shortLabel ?? '').length).toBeLessThanOrEqual(8)
  })

  test('Loja some com o módulo desligado', () => {
    expect(clienteNav('a-loja', { store: false }, '/a-loja').map((i) => i.label)).toEqual(['Início', 'Mais'])
  })

  test('Início só ativo em /a-loja; Loja na loja e nas subpáginas', () => {
    expect(ativos('/a-loja')).toEqual(['Início'])
    expect(ativos('/a-loja/loja')).toEqual(['Loja'])
    expect(ativos('/a-loja/loja/pedidos/abc')).toEqual(['Loja'])
  })

  test.each(['/a-loja/mais', '/a-loja/horarios', '/a-loja/horarios/abc', '/a-loja/pets/x', '/a-loja/premios', '/a-loja/premios/extrato', '/a-loja/agendar', '/a-loja/agendar/feito/x', '/a-loja/boas-vindas', '/a-loja/mais/excluir'])(
    'Mais fica ativo em %s',
    (p) => {
      expect(ativos(p)).toEqual(['Mais'])
    },
  )

  test('com a Loja desligada, a rota da loja conta como Mais (ela mostra o aviso de módulo desligado)', () => {
    expect(ativos('/a-loja/loja', false)).toEqual(['Mais'])
  })

  test('um slug que começa igual não ativa o item de outra loja', () => {
    expect(ativos('/a-loja-nova/horarios')).toEqual([])
    expect(ativos('/a-loja-nova')).toEqual([])
  })
})

describe('maisItems', () => {
  const rotulos = (i: Parameters<typeof maisItems>[1]) => {
    const r = maisItems('a-loja', i)
    return { meus: r.meus.map((x) => x.label), conta: r.conta.map((x) => x.label) }
  }

  test('sem fidelidade e sem nicho: Meus horários e Minha conta', () => {
    expect(rotulos({ loyalty: false, pets: false })).toEqual({ meus: ['Meus horários'], conta: ['Minha conta'] })
    expect(maisItems('a-loja', { loyalty: false, pets: false }).meus[0]?.href).toBe('/a-loja/horarios')
    expect(maisItems('a-loja', { loyalty: false, pets: false }).conta[0]?.href).toBe('/conta')
  })

  test('ordem: Meus horários, Meus pets (loja pet), Prêmios (fidelidade); a Loja não mora mais aqui', () => {
    expect(rotulos({ loyalty: true, pets: true })).toEqual({ meus: ['Meus horários', 'Meus pets', 'Prêmios'], conta: ['Minha conta'] })
    expect(rotulos({ loyalty: false, pets: true }).meus).toEqual(['Meus horários', 'Meus pets'])
    expect(rotulos({ loyalty: true, pets: false }).meus).toEqual(['Meus horários', 'Prêmios'])
    expect(maisItems('a-loja', { loyalty: true, pets: true }).meus.map((x) => x.href)).toEqual(['/a-loja/horarios', '/a-loja/pets', '/a-loja/premios'])
  })

  test('Prêmios mostra o saldo à direita', () => {
    const premios = maisItems('a-loja', { loyalty: true, pets: false, points: 120 }).meus.find((x) => x.label === 'Prêmios')
    expect(premios?.detail).toBe('120 pontos')
    expect(maisItems('a-loja', { loyalty: true, pets: false, points: 1 }).meus.at(-1)?.detail).toBe('1 ponto')
    expect(maisItems('a-loja', { loyalty: true, pets: false }).meus.at(-1)?.detail).toBeUndefined()
  })
})

describe('clienteImersivo', () => {
  test.each([
    ['/a-loja/agendar', true],
    ['/a-loja/agendar/feito/abc', false],
    ['/a-loja/boas-vindas', true],
    ['/a-loja/horarios/abc/remarcar', true],
    ['/a-loja', false],
    ['/a-loja/horarios', false],
    ['/a-loja/horarios/abc', false],
    ['/a-loja/pets', false],
    ['/a-loja/agendarx', false],
  ])('%s → %s', (path, esperado) => {
    expect(clienteImersivo('a-loja', path)).toBe(esperado)
  })
})
