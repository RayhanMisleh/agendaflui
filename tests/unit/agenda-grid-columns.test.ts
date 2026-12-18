import type { AgendaPage, PageColumn, PageSlip, PageWeekColumn } from '@/server/domain/scheduling/agenda-page'
import { colunasDaSemana, colunasDoDia, porProfissional } from '@/app/app/painel/agenda/grid-columns'

const slip = { id: 's' } as PageSlip
const col = (id: string, working: PageColumn['working']): PageColumn => ({ id, name: id.toUpperCase(), avatarUrl: null, colorIndex: 2, inactive: false, slips: [slip], blocks: [], working })
const dia = (date: string, closed: boolean, working: PageWeekColumn['working']): PageWeekColumn => ({ date, weekday: 'TUESDAY', isToday: date === '2026-11-17', closed, slips: [slip], blocks: [], working })
const page = (o: Partial<AgendaPage>): AgendaPage => ({ date: '2026-11-17', today: '2026-11-17', closed: { closed: false, reason: null }, columns: [], weekColumns: [], selected: [], professionals: [], ...o }) as AgendaPage

test('dia: uma coluna por profissional; sem expediente ou dia fechado fica hachurada', () => {
  const cols = colunasDoDia(page({ columns: [col('a', [{ startMin: 540, endMin: 1020 }]), col('b', [])] }))
  expect(cols.map((c) => [c.key, c.professionalId, c.title, c.closed, c.isToday])).toEqual([['a', 'a', 'A', false, true], ['b', 'b', 'B', true, true]])
  expect(colunasDoDia(page({ closed: { closed: true, reason: 'Feriado' }, columns: [col('a', [{ startMin: 540, endMin: 1020 }])] }))[0]?.closed).toBe(true)
})

test('semana: uma coluna por dia, com o dia abreviado e o número, e sem profissional fixo', () => {
  const cols = colunasDaSemana(page({ weekColumns: [dia('2026-11-17', false, [{ startMin: 540, endMin: 1020 }]), dia('2026-11-08', true, [])] }))
  expect(cols.map((c) => [c.key, c.professionalId, c.title, c.subtitle, c.closed, c.isToday])).toEqual([
    ['2026-11-17', null, 'Ter', '17', false, true],
    ['2026-11-08', null, 'Ter', '8', true, false],
  ])
})

test('a cor é a do profissional quando vários aparecem; um só, a da situação', () => {
  const p = (id: string) => ({ id, name: id, avatarUrl: null, colorIndex: 0, unitIds: [] })
  expect(porProfissional(page({ professionals: [p('a'), p('b')] }))).toBe(true)
  expect(porProfissional(page({ professionals: [p('a'), p('b')], selected: ['a'] }))).toBe(false)
  expect(porProfissional(page({ professionals: [p('a'), p('b'), p('c')], selected: ['a', 'b'] }))).toBe(true)
  expect(porProfissional(page({ professionals: [p('a')] }))).toBe(false)
})
