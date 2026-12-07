import { z } from '@/server/domain/errors'
import { reaisToCents } from '@/server/domain/platform/billing/money'
import type { AsaasPayment, AsaasSubscription } from './index'

/*
 * Formato das respostas do Asaas. Zod em toda resposta: campo mudado vira `invalid_response` na borda, não um `undefined` adiante.
 * Campos que não lemos são ignorados. Valores em reais viram centavos por `reaisToCents` (por texto).
 */

const text = z.string()
const textOrNull = z.string().nullish().transform((v) => v ?? null)
const cents = z.number().transform((v, ctx) => {
  try {
    return reaisToCents(v)
  } catch {
    ctx.addIssue({ code: 'custom', message: 'valor inválido' })
    return z.NEVER
  }
})
const BILLING_TYPES = ['PIX', 'BOLETO', 'CREDIT_CARD'] as const

export const paymentSchema = z
  .object({
    id: text,
    subscription: textOrNull,
    customer: text,
    status: text,
    deleted: z.boolean().nullish().transform((v) => v ?? false),
    value: cents,
    netValue: cents.nullish().transform((v) => v ?? null),
    refunds: z.array(z.object({ value: cents, status: z.string().nullish() })).nullish(),
    dueDate: text,
    originalDueDate: textOrNull,
    billingType: text.transform((v): AsaasPayment['billingType'] => BILLING_TYPES.find((t) => t === v) ?? 'UNDEFINED'),
    invoiceUrl: textOrNull,
    bankSlipUrl: textOrNull,
    clientPaymentDate: textOrNull,
    paymentDate: textOrNull,
    externalReference: textOrNull,
  })
  .transform(
    (p): AsaasPayment => ({
      id: p.id,
      subscriptionId: p.subscription,
      customerId: p.customer,
      status: p.status,
      deleted: p.deleted,
      valueCents: p.value,
      netValueCents: p.netValue,
      refundedCents: (p.refunds ?? []).filter((r) => r.status == null || r.status === 'DONE').reduce((sum, r) => sum + r.value, 0),
      dueDate: p.dueDate,
      originalDueDate: p.originalDueDate,
      billingType: p.billingType,
      invoiceUrl: p.invoiceUrl,
      bankSlipUrl: p.bankSlipUrl,
      paidDate: p.clientPaymentDate ?? p.paymentDate,
      externalReference: p.externalReference,
    }),
  )

export const subscriptionSchema = z
  .object({
    id: text,
    customer: text,
    status: z.enum(['ACTIVE', 'INACTIVE', 'EXPIRED']),
    deleted: z.boolean().nullish().transform((v) => v ?? false),
    value: cents,
    nextDueDate: text,
    billingType: z.enum(['PIX', 'BOLETO']),
    externalReference: textOrNull,
  })
  .transform(
    (s): AsaasSubscription => ({
      id: s.id,
      customerId: s.customer,
      status: s.status,
      deleted: s.deleted,
      valueCents: s.value,
      nextDueDate: s.nextDueDate,
      billingType: s.billingType,
      externalReference: s.externalReference,
    }),
  )

/** Lista paginada do Asaas: `data` do tipo dado e `hasMore`. */
export const listOf = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item), hasMore: z.boolean().nullish().transform((v) => v ?? false) })

export const idSchema = z.object({ id: text })
export const commercialInfoSchema = z.object({ companyName: textOrNull, name: textOrNull })
export const walletsSchema = z.object({ data: z.array(idSchema) })
export const pixKeysSchema = z.object({ data: z.array(z.object({ status: text })) })
export const pixQrSchema = z.object({ payload: text, expirationDate: textOrNull })
export const identificationFieldSchema = z.object({ identificationField: text })
export const webhookSchema = z.object({
  enabled: z.boolean().nullish().transform((v) => v ?? true),
  interrupted: z.boolean().nullish().transform((v) => v ?? false),
})
export const errorBodySchema = z.object({ errors: z.array(z.object({ code: text, description: text.nullish().transform((v) => v ?? '') })) })
