import { describe, expect, test } from 'vitest'
import { pagoEmRotulo } from '@/app/dev/(app)/contas/[id]/cobranca/rotulos'

const fmt = (d: Date) => d.toISOString().slice(0, 10)

describe('pagoEmRotulo', () => {
  test('pago mostra a data; em aberto diz "Em aberto"; cancelado, estornado e chargeback mostram traço', () => {
    expect(pagoEmRotulo('RECEIVED', new Date('2026-12-05T12:00:00Z'), fmt)).toBe('2026-12-05')
    expect(pagoEmRotulo('PENDING', null, fmt)).toBe('Em aberto')
    expect(pagoEmRotulo('OVERDUE', null, fmt)).toBe('Em aberto')
    for (const s of ['CANCELED', 'REFUNDED', 'CHARGEBACK'] as const) expect(pagoEmRotulo(s, null, fmt)).toBe('—')
  })
})
