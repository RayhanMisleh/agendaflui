import { camposDoBloqueio, minutoDe, opcoesDeHora } from '@/app/app/painel/agenda/bloqueio-horas'

test('minutoDe lê HH:mm e 24:00', () => {
  expect(minutoDe('09:15')).toBe(555)
  expect(minutoDe('24:00')).toBe(1440)
})

test('opcoesDeHora anda no passo e mantém o valor atual fora do passo', () => {
  expect(opcoesDeHora(30, 0, 120, 45)).toEqual([0, 30, 45, 60, 90, 120])
  expect(opcoesDeHora(30, 5, 90, 60)).toEqual([30, 60, 90])
})

test('camposDoBloqueio: dia inteiro e fim às 24:00 vão até 00:00 do dia seguinte', () => {
  expect(camposDoBloqueio('2026-11-17', true, 600, 700)).toEqual({ startDate: '2026-11-17', startTime: '00:00', endDate: '2026-11-18', endTime: '00:00' })
  expect(camposDoBloqueio('2026-11-17', false, 600, 1440)).toEqual({ startDate: '2026-11-17', startTime: '10:00', endDate: '2026-11-18', endTime: '00:00' })
  expect(camposDoBloqueio('2026-11-17', false, 600, 660)).toEqual({ startDate: '2026-11-17', startTime: '10:00', endDate: '2026-11-17', endTime: '11:00' })
})
