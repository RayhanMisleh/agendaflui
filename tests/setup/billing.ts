import type { Business } from '@/server/db/generated/client'
import { prisma } from '@/server/db/client'
import { ASAAS_KEY_AAD, hashWebhookToken } from '@/server/domain/platform/asaas-secrets'
import { sealSecret } from '@/server/auth/secret-box'
import type { AsaasCreds } from '@/server/integrations'
import { fakeAsaas, type FakeAsaas } from '@/server/integrations/fakes'
import { setIntegrationsForTests } from '@/server/integrations'
import { localToDbDate } from '@/server/time'
import { makeBusiness } from './factories'

// Valores inventados só para os testes.
export const CHAVE_ASAAS = '$aact_test_chave_inventada_0123456789_wxyz'
export const TOKEN_WEBHOOK = 'token-de-webhook-inventado-0123456789'
export const CREDS: AsaasCreds = { apiKey: CHAVE_ASAAS, environment: 'SANDBOX' }

export type CenaCobranca = {
  business: Business
  fake: FakeAsaas
  subscriptionId: string
  asaasSubscriptionId: string
  asaasCustomerId: string
  /** O primeiro mês, já gravado localmente e pendente no fake. */
  paymentId: string
  asaasPaymentId: string
}

/** Só a integração conectada com o Asaas falso (sem loja, customer nem assinatura). */
export async function conectarAsaasFalso(today = '2026-12-07'): Promise<FakeAsaas> {
  const fake = fakeAsaas({ today })
  setIntegrationsForTests({ asaas: fake })
  await prisma.billingSettings.create({
    data: {
      id: 1,
      environment: 'SANDBOX',
      apiKeyEnc: sealSecret(CHAVE_ASAAS, ASAAS_KEY_AAD),
      apiKeyLast4: CHAVE_ASAAS.slice(-4),
      webhookStatus: 'ACTIVE',
      webhookTokenHash: hashWebhookToken(TOKEN_WEBHOOK),
    },
  })
  return fake
}

/** Integração conectada, uma loja com customer, assinatura `ACTIVE` e o primeiro mês (vence em 10/12/2026). */
export async function cenaCobranca(o: { subscriptionStatus?: 'ACTIVE' | 'CREATING' } = {}): Promise<CenaCobranca> {
  const fake = fakeAsaas({ today: '2026-12-07' })
  setIntegrationsForTests({ asaas: fake })
  await prisma.billingSettings.create({
    data: {
      id: 1,
      environment: 'SANDBOX',
      apiKeyEnc: sealSecret(CHAVE_ASAAS, ASAAS_KEY_AAD),
      apiKeyLast4: CHAVE_ASAAS.slice(-4),
      webhookStatus: 'ACTIVE',
      webhookTokenHash: hashWebhookToken(TOKEN_WEBHOOK),
    },
  })
  const business = await makeBusiness()
  const customer = await fake.createCustomer(CREDS, {
    name: business.name,
    cpfCnpj: '12345678909',
    email: null,
    mobilePhone: null,
    externalReference: business.id,
    notificationDisabled: true,
  })
  await prisma.billingCustomer.create({
    data: { businessId: business.id, environment: 'SANDBOX', asaasCustomerId: customer.id, document: '12345678909', publicToken: business.id.replaceAll('-', '') },
  })
  const creating = o.subscriptionStatus === 'CREATING'
  const sub = await prisma.billingSubscription.create({
    data: { businessId: business.id, status: o.subscriptionStatus ?? 'ACTIVE', valueCents: 9900, firstDueDate: localToDbDate('2026-12-10'), method: 'PIX' },
  })
  const asaasSub = await fake.createSubscription(CREDS, {
    customerId: customer.id,
    billingType: 'PIX',
    cycle: 'MONTHLY',
    valueCents: 9900,
    nextDueDate: '2026-12-10',
    description: 'Mensalidade',
    externalReference: sub.id,
    fineBp: 0,
    interestMonthBp: 0,
  })
  const asaasPayment = [...fake.payments.values()].find((p) => p.subscriptionId === asaasSub.id)
  if (asaasPayment === undefined) throw new Error('o fake deveria ter criado o primeiro mês')
  let paymentId = ''
  if (!creating) {
    await prisma.billingSubscription.update({ where: { id: sub.id }, data: { asaasSubscriptionId: asaasSub.id } })
    const pay = await prisma.billingPayment.create({
      data: {
        businessId: business.id,
        subscriptionId: sub.id,
        asaasPaymentId: asaasPayment.id,
        dueDate: localToDbDate('2026-12-10'),
        originalDueDate: localToDbDate('2026-12-10'),
        valueCents: 9900,
        status: 'PENDING',
        billingType: 'PIX',
      },
    })
    paymentId = pay.id
  }
  return {
    business,
    fake,
    subscriptionId: sub.id,
    asaasSubscriptionId: asaasSub.id,
    asaasCustomerId: customer.id,
    paymentId,
    asaasPaymentId: asaasPayment.id,
  }
}
