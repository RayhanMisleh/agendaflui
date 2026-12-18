import { agendaHref, alternarProfissional } from '@/app/app/painel/agenda/agenda-href'

import type { AgendaEstado } from '@/app/app/painel/agenda/agenda-href'

const base: AgendaEstado = { visao: 'dia', data: '2026-11-17', lista: 'dia', profissionais: [], cancelados: false }

test('o endereço leva só o que foge do padrão', () => {
  expect(agendaHref(base)).toBe('/painel/agenda?visao=dia&data=2026-11-17')
  expect(agendaHref({ ...base, visao: 'lista', lista: 'semana' })).toBe('/painel/agenda?visao=lista&data=2026-11-17&lista=semana')
  expect(agendaHref({ ...base, visao: 'lista' })).toBe('/painel/agenda?visao=lista&data=2026-11-17')
  expect(agendaHref({ ...base, lista: 'semana' })).toBe('/painel/agenda?visao=dia&data=2026-11-17')
  expect(agendaHref({ ...base, profissionais: ['a', 'b'], cancelados: true })).toBe('/painel/agenda?visao=dia&data=2026-11-17&profissionais=a%2Cb&cancelados=1')
})

test('ligar e desligar um profissional do filtro', () => {
  expect(alternarProfissional([], 'a')).toEqual(['a'])
  expect(alternarProfissional(['a'], 'b')).toEqual(['a', 'b'])
  expect(alternarProfissional(['a', 'b'], 'a')).toEqual(['b'])
  expect(alternarProfissional(['a'], 'a')).toEqual([])
})

test('a unidade do filtro vai para a URL; sem ela (todas), nada', () => {
  expect(agendaHref({ ...base, unidade: 'u1' })).toBe('/painel/agenda?visao=dia&data=2026-11-17&unidade=u1')
  expect(agendaHref({ ...base, unidade: null })).toBe('/painel/agenda?visao=dia&data=2026-11-17')
})
