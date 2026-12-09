import { dataDoHorario } from '@/app/app/[slug]/(area)/horarios/_lib/data'

test('horário do ano corrente da loja: sem o ano', () => {
  expect(dataDoHorario('2026-12-09', '2026-12-08')).toBe('quarta-feira, 9 de dezembro')
})

test('horário de outro ano (anterior ou seguinte): com o ano', () => {
  expect(dataDoHorario('2025-12-08', '2026-12-08')).toBe('segunda-feira, 8 de dezembro de 2025')
  expect(dataDoHorario('2027-01-04', '2026-12-08')).toBe('segunda-feira, 4 de janeiro de 2027')
})
