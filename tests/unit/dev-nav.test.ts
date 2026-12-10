import { DEV_NAV, isNavActive } from '@/ui/shells/dev-nav'

test('o painel dev tem seis destinos, na ordem do desenho', () => {
  expect(DEV_NAV.map((n) => [n.label, n.href])).toEqual([
    ['Visão geral', '/'],
    ['Contas', '/contas'],
    ['Cobrança', '/cobranca'],
    ['Admins', '/admins'],
    ['Auditoria', '/auditoria'],
    ['Configurações', '/configuracoes'],
  ])
})

test('não há destino para chaves de app', () => {
  expect(DEV_NAV.some((n) => n.href === '/chaves')).toBe(false)
})

test('a raiz só ativa a Visão geral', () => {
  expect(isNavActive('/', '/')).toBe(true)
  expect(isNavActive('/contas', '/')).toBe(false)
})

test('subpáginas ativam o destino pai', () => {
  expect(isNavActive('/contas', '/contas')).toBe(true)
  expect(isNavActive('/contas/abc', '/contas')).toBe(true)
  expect(isNavActive('/contas/nova', '/contas')).toBe(true)
})

test('um prefixo parecido não ativa o destino errado', () => {
  expect(isNavActive('/contas-antigas', '/contas')).toBe(false)
  expect(isNavActive('/configuracoes/x', '/contas')).toBe(false)
})

test('os itens do dev têm rótulo curto para a barra do celular, sem perder o completo', () => {
  const curtos = DEV_NAV.map((n) => n.shortLabel ?? n.label)
  expect(curtos.slice(0, 4)).toEqual(['Geral', 'Contas', 'Cobrança', 'Admins'])
  for (const c of curtos) expect(c.length).toBeLessThanOrEqual(9)
})

test('as subpáginas de Auditoria e Configurações ativam o próprio destino', () => {
  expect(isNavActive('/auditoria/sistema', '/auditoria')).toBe(true)
  expect(isNavActive('/configuracoes/asaas', '/configuracoes')).toBe(true)
  expect(isNavActive('/configuracoes/asaas', '/auditoria')).toBe(false)
})
