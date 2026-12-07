import { describe, expect, it } from 'vitest'
import {
  daysOverdue,
  effectiveStatus,
  isOpen,
  isPaid,
  localStatusFromAsaas,
  payableBucket,
} from '@/server/domain/platform/billing/status'

describe('localStatusFromAsaas', () => {
  it.each([
    [{ status: 'PENDING', deleted: true }, 'CANCELED'],
    [{ status: 'REFUND_IN_PROGRESS', deleted: false }, null],
    [{ status: 'REFUND_REQUESTED', deleted: false }, null],
    [{ status: 'DUNNING_REQUESTED', deleted: false }, null],
    [{ status: 'ALGO_NOVO', deleted: false }, null],
    [{ status: 'RECEIVED_IN_CASH', deleted: false }, 'RECEIVED_IN_CASH'],
    [{ status: 'DUNNING_RECEIVED', deleted: false }, 'RECEIVED'],
    [{ status: 'CHARGEBACK_REQUESTED', deleted: false }, 'CHARGEBACK'],
    [{ status: 'CHARGEBACK_DISPUTE', deleted: false }, 'CHARGEBACK'],
    [{ status: 'AWAITING_CHARGEBACK_REVERSAL', deleted: false }, 'CHARGEBACK'],
    [{ status: 'AWAITING_RISK_ANALYSIS', deleted: false }, 'IN_ANALYSIS'],
    [{ status: 'CONFIRMED', deleted: false }, 'CONFIRMED'],
    [{ status: 'REFUNDED', deleted: false }, 'REFUNDED'],
    [{ status: 'REFUNDED', deleted: false, refundedCents: 5000, valueCents: 14990 }, 'PARTIALLY_REFUNDED'],
    [{ status: 'REFUNDED', deleted: false, refundedCents: 14990, valueCents: 14990 }, 'REFUNDED'],
  ] as const)('%j → %s', (snapshot, expected) => {
    expect(localStatusFromAsaas(snapshot)).toBe(expected)
  })
})

describe('pago, aberto e vencido efetivo', () => {
  it('classifica pago e em aberto', () => {
    expect(isPaid('RECEIVED')).toBe(true)
    expect(isPaid('PARTIALLY_REFUNDED')).toBe(true)
    expect(isPaid('OVERDUE')).toBe(false)
    expect(isOpen('REFUSED')).toBe(true)
    expect(isOpen('CANCELED')).toBe(false)
    expect(isOpen('CHARGEBACK')).toBe(false)
  })

  it('PENDING vencido vale OVERDUE; no dia do vencimento continua PENDING', () => {
    expect(effectiveStatus('PENDING', '2027-01-10', '2027-01-11')).toBe('OVERDUE')
    expect(effectiveStatus('PENDING', '2027-01-10', '2027-01-10')).toBe('PENDING')
    expect(effectiveStatus('RECEIVED', '2027-01-10', '2027-02-10')).toBe('RECEIVED')
  })

  it('conta dias de atraso', () => {
    expect(daysOverdue('2027-01-10', '2027-01-15')).toBe(5)
    expect(daysOverdue('2027-01-10', '2027-01-10')).toBe(0)
    expect(daysOverdue('2027-01-10', '2027-01-05')).toBe(0)
  })

  it('separa a pagar do próximo', () => {
    expect(payableBucket('2027-02-10', '2027-01-15', 10)).toBe('upcoming')
    expect(payableBucket('2027-01-25', '2027-01-15', 10)).toBe('payable')
    expect(payableBucket('2027-01-05', '2027-01-15', 10)).toBe('payable')
  })
})
