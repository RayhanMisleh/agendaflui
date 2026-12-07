import { beforeEach, describe, expect, test } from 'vitest'
import { prisma } from '@/server/db/client'
import { resetDb } from '../setup/db'
import { makeBusiness } from '../setup/factories'

beforeEach(async () => {
  await resetDb()
})

/** Prisma 7 + adaptador pg: o erro do Postgres vem em meta.driverAdapterError.cause. */
function textoDoErro(e: unknown): string {
  const cause = (e as { meta?: { driverAdapterError?: { cause?: { message?: string; constraint?: string } } } }).meta?.driverAdapterError?.cause
  return `${cause?.constraint ?? ''} ${cause?.message ?? ''} ${e instanceof Error ? e.message : ''}`
}

async function recusa(promessa: Promise<unknown>, restricao: string): Promise<void> {
  const erro = await promessa.then(
    () => null,
    (e: unknown) => e,
  )
  expect(erro, `esperava recusa por ${restricao}`).not.toBeNull()
  expect(textoDoErro(erro)).toContain(restricao)
}

const PRIMEIRO_VENCIMENTO = new Date('2026-12-10T00:00:00Z')

function assinatura(businessId: string, status: 'CREATING' | 'ACTIVE' | 'CANCELED' | 'CANCEL_FAILED') {
  return prisma.billingSubscription.create({
    data: { businessId, status, valueCents: 4990, firstDueDate: PRIMEIRO_VENCIMENTO, method: 'PIX' },
  })
}

describe('billing_subscriptions', () => {
  test('uma assinatura CREATING ou ACTIVE por loja', async () => {
    const b = await makeBusiness()
    await assinatura(b.id, 'ACTIVE')
    await recusa(assinatura(b.id, 'ACTIVE'), 'billing_subscriptions_one_open_key')
    await recusa(assinatura(b.id, 'CREATING'), 'billing_subscriptions_one_open_key')
    await assinatura(b.id, 'CANCELED')
    await assinatura(b.id, 'CANCEL_FAILED')
    expect(await prisma.billingSubscription.count({ where: { businessId: b.id } })).toBe(3)
  })

  test('outra loja pode ter a sua assinatura aberta', async () => {
    const [a, b] = [await makeBusiness(), await makeBusiness()]
    await assinatura(a.id, 'CREATING')
    await assinatura(b.id, 'CREATING')
  })

  test('valueCents precisa ser maior que zero', async () => {
    const b = await makeBusiness()
    await recusa(
      prisma.billingSubscription.create({ data: { businessId: b.id, status: 'ACTIVE', valueCents: 0, firstDueDate: PRIMEIRO_VENCIMENTO, method: 'PIX' } }),
      'billing_subscriptions_value_check',
    )
  })
})

describe('billing_settings', () => {
  test('só aceita id 1', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    await recusa(prisma.billingSettings.create({ data: { id: 2 } }), 'billing_settings_single_row')
  })

  test.each([
    ['fineBp', { fineBp: 201 }, 'billing_settings_fine_bp_check'],
    ['interestMonthBp', { interestMonthBp: 101 }, 'billing_settings_interest_month_bp_check'],
    ['defaultDueDay 29', { defaultDueDay: 29 }, 'billing_settings_default_due_day_check'],
    ['defaultDueDay 0', { defaultDueDay: 0 }, 'billing_settings_default_due_day_check'],
    ['defaultValueCents', { defaultValueCents: 0 }, 'billing_settings_default_value_check'],
    ['suspensionReviewDays', { suspensionReviewDays: 91 }, 'billing_settings_suspension_review_days_check'],
    ['payableWindowDays', { payableWindowDays: 32 }, 'billing_settings_payable_window_days_check'],
  ])('faixa: %s fora do limite é recusada', async (_nome, dados, restricao) => {
    await recusa(prisma.billingSettings.create({ data: { id: 1, ...dados } }), restricao)
  })

  test('os limites das faixas são aceitos', async () => {
    await prisma.billingSettings.create({
      data: { id: 1, fineBp: 200, interestMonthBp: 100, defaultDueDay: 28, defaultValueCents: 1, suspensionReviewDays: 90, payableWindowDays: 31 },
    })
  })
})

describe('billing_reminders', () => {
  test('skipReason só aceita os três motivos', async () => {
    const b = await makeBusiness()
    const sub = await assinatura(b.id, 'ACTIVE')
    const pagamento = await prisma.billingPayment.create({
      data: {
        businessId: b.id,
        subscriptionId: sub.id,
        asaasPaymentId: 'pay_1',
        dueDate: PRIMEIRO_VENCIMENTO,
        originalDueDate: PRIMEIRO_VENCIMENTO,
        valueCents: 4990,
        status: 'PENDING',
      },
    })
    for (const [i, motivo] of (['superseded', 'manual', 'before_creation'] as const).entries()) {
      const step = (['BEFORE', 'DUE_TODAY', 'OVERDUE_1'] as const)[i]!
      await prisma.billingReminder.create({ data: { paymentId: pagamento.id, businessId: b.id, step, status: 'SKIPPED', skipReason: motivo } })
    }
    await recusa(
      prisma.billingReminder.create({ data: { paymentId: pagamento.id, businessId: b.id, step: 'PAID', status: 'SKIPPED', skipReason: 'outro' } }),
      'billing_reminders_skip_reason_check',
    )
    await recusa(
      prisma.billingReminder.create({ data: { paymentId: pagamento.id, businessId: b.id, step: 'BEFORE', status: 'SENT' } }),
      'billing_reminders_payment_id_step_key',
    )
  })
})

describe('lojas e agendador', () => {
  test('o slug pagar é recusado', async () => {
    await recusa(makeBusiness({ slug: 'pagar' }), 'businesses_slug_not_reserved')
  })

  test('scheduler_runs aceita billing e billing_daily', async () => {
    const agora = new Date('2026-12-07T12:00:00Z')
    for (const kind of ['billing', 'billing_daily']) {
      await prisma.schedulerRun.create({ data: { kind, startedAt: agora, finishedAt: agora, ok: true, summary: '' } })
    }
    expect(await prisma.schedulerRun.count({ where: { kind: { in: ['billing', 'billing_daily'] } } })).toBe(2)
    await recusa(prisma.schedulerRun.create({ data: { kind: 'outro', startedAt: agora, ok: true } }), 'scheduler_runs_kind_check')
  })
})
