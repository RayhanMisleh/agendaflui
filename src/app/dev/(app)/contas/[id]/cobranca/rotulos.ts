import type { BillingPaymentStatus } from '@/server/db/generated/client'
import { METHOD_LABEL } from '@/server/domain/platform/billing/methods'
import { OPEN_STATUSES } from '@/server/domain/platform/billing/status'
import type { BadgeTone } from '@/ui/components'

/** O selo de cada situação do mês, nas telas de cobrança. */
export const STATUS_DO_MES: Record<BillingPaymentStatus, { tone: BadgeTone; label: string }> = {
  PENDING: { tone: 'pending', label: 'A pagar' },
  OVERDUE: { tone: 'no-show', label: 'Vencida' },
  IN_ANALYSIS: { tone: 'pending', label: 'Em análise' },
  REFUSED: { tone: 'no-show', label: 'Recusada' },
  CONFIRMED: { tone: 'confirmed', label: 'Confirmada' },
  RECEIVED: { tone: 'done', label: 'Paga' },
  RECEIVED_IN_CASH: { tone: 'done', label: 'Paga em dinheiro' },
  PARTIALLY_REFUNDED: { tone: 'neutral', label: 'Estornada em parte' },
  CHARGEBACK: { tone: 'no-show', label: 'Chargeback' },
  REFUNDED: { tone: 'neutral', label: 'Estornada' },
  CANCELED: { tone: 'canceled', label: 'Cancelada' },
}

/** As formas de pagamento, como o dono do produto as lê. */
export const FORMA_DO_MES = METHOD_LABEL

/** A coluna "Pago em": a data do pagamento; "Em aberto" só para o mês ainda a receber; "—" para cancelado, estornado e afins. */
export function pagoEmRotulo(status: BillingPaymentStatus, paidAt: Date | null, formatar: (d: Date) => string): string {
  if (paidAt !== null) return formatar(paidAt)
  return OPEN_STATUSES.includes(status) ? 'Em aberto' : '—'
}
