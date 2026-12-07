import type { BillingPaymentStatus } from '@/server/db/generated/client'
import { daysBetween } from '@/server/time'

/** O que se lê do pagamento no Asaas para decidir o estado local (a consulta à API, não o corpo do webhook). */
export type AsaasPaymentSnapshot = {
  status: string
  deleted: boolean
  /** Valor já estornado, em centavos. */
  refundedCents?: number
  /** Valor da cobrança, em centavos: só serve para distinguir estorno parcial de total. */
  valueCents?: number
}

/** Estado local para o do Asaas; `null` mantém o estado atual (estados transitórios e desconhecidos). */
export function localStatusFromAsaas(s: AsaasPaymentSnapshot): BillingPaymentStatus | null {
  if (s.deleted) return 'CANCELED'
  switch (s.status) {
    case 'PENDING':
    case 'OVERDUE':
    case 'CONFIRMED':
    case 'RECEIVED':
    case 'RECEIVED_IN_CASH':
      return s.status
    case 'DUNNING_RECEIVED':
      return 'RECEIVED'
    case 'CHARGEBACK_REQUESTED':
    case 'CHARGEBACK_DISPUTE':
    case 'AWAITING_CHARGEBACK_REVERSAL':
      return 'CHARGEBACK'
    case 'AWAITING_RISK_ANALYSIS':
      return 'IN_ANALYSIS'
    case 'REFUNDED': {
      const partial =
        s.refundedCents !== undefined &&
        s.refundedCents > 0 &&
        s.valueCents !== undefined &&
        s.refundedCents < s.valueCents
      return partial ? 'PARTIALLY_REFUNDED' : 'REFUNDED'
    }
    default:
      return null
  }
}

/** Pago (spec §9.2). */
export const PAID_STATUSES: readonly BillingPaymentStatus[] = [
  'CONFIRMED',
  'RECEIVED',
  'RECEIVED_IN_CASH',
  'PARTIALLY_REFUNDED',
]

/** Em aberto (spec §9.2). */
export const OPEN_STATUSES: readonly BillingPaymentStatus[] = ['PENDING', 'OVERDUE', 'IN_ANALYSIS', 'REFUSED']

export function isPaid(s: BillingPaymentStatus): boolean {
  return PAID_STATUSES.includes(s)
}

export function isOpen(s: BillingPaymentStatus): boolean {
  return OPEN_STATUSES.includes(s)
}

/** Vencido efetivo: `PENDING` com vencimento antes de hoje vale `OVERDUE`, sem depender do webhook. */
export function effectiveStatus(s: BillingPaymentStatus, dueDate: string, today: string): BillingPaymentStatus {
  return s === 'PENDING' && dueDate < today ? 'OVERDUE' : s
}

/** Dias de atraso (0 se não venceu). */
export function daysOverdue(dueDate: string, today: string): number {
  return Math.max(0, daysBetween(dueDate, today))
}

/** "A pagar" (vence em até `windowDays`) ou "próximo" (spec §6.9). */
export function payableBucket(dueDate: string, today: string, windowDays: number): 'payable' | 'upcoming' {
  return daysBetween(today, dueDate) <= windowDays ? 'payable' : 'upcoming'
}

/**
 * Até quantos dias à frente um mês em aberto pode ser pago pelo link: a janela ou, se for maior, a etapa "antes" ligada (a
 * régua nunca manda um link que abra "em dia"). A fila de avisos e a página pública usam este mesmo horizonte.
 */
export function payableHorizonDays(windowDays: number, steps: readonly { step: string; enabled: boolean; days: number | null }[]): number {
  const before = steps.find((x) => x.step === 'BEFORE' && x.enabled)
  return Math.max(windowDays, before?.days ?? 0)
}
