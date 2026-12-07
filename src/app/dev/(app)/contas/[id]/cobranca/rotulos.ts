import type { BillingPaymentStatus } from '@/server/db/generated/client'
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
export const FORMA_DO_MES = { PIX: 'Pix', BOLETO: 'Boleto', PIX_BOLETO: 'Boleto com Pix' } as const
