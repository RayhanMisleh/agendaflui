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
    ['payableWindowDays', { payableWindowDays: 32 }, 'billing_settings_payable_window_days_check'],
  ])('faixa: %s fora do limite é recusada', async (_nome, dados, restricao) => {
    await recusa(prisma.billingSettings.create({ data: { id: 1, ...dados } }), restricao)
  })

  test('os limites das faixas são aceitos', async () => {
    await prisma.billingSettings.create({
      data: { id: 1, fineBp: 200, interestMonthBp: 100, payableWindowDays: 31 },
    })
  })
})

describe('billing_plans', () => {
  const base = { name: 'Mensal', valueCents: 11900, cycle: 'MONTHLY', method: 'PIX_CARD' } as const

  test('valor e fidelidade têm faixa', async () => {
    await recusa(prisma.billingPlan.create({ data: { ...base, valueCents: 0 } }), 'billing_plans_value_check')
    await recusa(prisma.billingPlan.create({ data: { ...base, commitmentMonths: 37 } }), 'billing_plans_commitment_check')
    await recusa(prisma.billingPlan.create({ data: { ...base, commitmentMonths: -1 } }), 'billing_plans_commitment_check')
    await prisma.billingPlan.create({ data: { ...base, commitmentMonths: 36 } })
  })

  test('o nome é único sem diferenciar maiúsculas', async () => {
    await prisma.billingPlan.create({ data: base })
    await recusa(prisma.billingPlan.create({ data: { ...base, name: 'MENSAL' } }), 'billing_plans_name_key')
  })

  test('apagar o plano solta a conta e a cobrança, que ficam sem plano', async () => {
    const plano = await prisma.billingPlan.create({ data: base })
    const b = await makeBusiness({ billingPlanId: plano.id })
    const sub = await assinatura(b.id, 'ACTIVE')
    await prisma.billingSubscription.update({ where: { id: sub.id }, data: { planId: plano.id, planName: 'Mensal' } })
    await prisma.billingPlan.delete({ where: { id: plano.id } })
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).billingPlanId).toBeNull()
    const depois = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })
    expect(depois.planId).toBeNull()
    expect(depois.planName).toBe('Mensal')
  })

  test('a cobrança também limita a fidelidade', async () => {
    const b = await makeBusiness()
    const sub = await assinatura(b.id, 'ACTIVE')
    await recusa(prisma.billingSubscription.update({ where: { id: sub.id }, data: { commitmentMonths: 40 } }), 'billing_subscriptions_commitment_check')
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
