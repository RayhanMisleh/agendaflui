import type { BillingMethod } from '@/server/db/generated/client'
import type { AsaasBillingType } from '@/server/integrations'

/*
 * A forma de cobrança do plano e da mensalidade. Nunca recebemos dado de cartão: o cartão é sempre pago na fatura do Asaas.
 * Sem `server-only`: as telas leem os rótulos e as perguntas "aceita Pix/boleto/cartão".
 */

export const METHOD_LABEL: Record<BillingMethod, string> = {
  PIX: 'Pix',
  BOLETO: 'Boleto',
  PIX_BOLETO: 'Pix ou boleto',
  CREDIT_CARD: 'Cartão',
  PIX_CARD: 'Cartão ou Pix',
}

export const CYCLE_LABEL = { MONTHLY: 'Mensal', YEARLY: 'Anual' } as const

export const acceptsPix = (m: BillingMethod): boolean => m === 'PIX' || m === 'PIX_BOLETO' || m === 'PIX_CARD'
export const acceptsBoleto = (m: BillingMethod): boolean => m === 'BOLETO' || m === 'PIX_BOLETO'
export const acceptsCard = (m: BillingMethod): boolean => m === 'CREDIT_CARD' || m === 'PIX_CARD'

/** A forma no Asaas: Pix, boleto e cartão têm a própria; "Pix ou boleto" é boleto (que traz o QR), "cartão ou Pix" deixa escolher. */
export function asaasBillingType(m: BillingMethod): AsaasBillingType {
  switch (m) {
    case 'PIX':
      return 'PIX'
    case 'BOLETO':
    case 'PIX_BOLETO':
      return 'BOLETO'
    case 'CREDIT_CARD':
      return 'CREDIT_CARD'
    case 'PIX_CARD':
      return 'UNDEFINED'
  }
}

/** A forma local a partir da que o Asaas tem: a local vale enquanto ainda corresponde (o Asaas não distingue "Pix ou boleto" de boleto). */
export function methodFromAsaas(remote: AsaasBillingType, current: BillingMethod): BillingMethod {
  if (asaasBillingType(current) === remote) return current
  switch (remote) {
    case 'PIX':
      return 'PIX'
    case 'BOLETO':
      return 'BOLETO'
    case 'CREDIT_CARD':
      return 'CREDIT_CARD'
    case 'UNDEFINED':
      return 'PIX_CARD'
  }
}

/** A forma gravada num mês: a que o Asaas informa; `UNDEFINED` (ainda sem escolha do pagador) fica sem forma. */
export function paymentMethodOf(type: AsaasBillingType): 'PIX' | 'BOLETO' | 'CREDIT_CARD' | null {
  return type === 'UNDEFINED' ? null : type
}
