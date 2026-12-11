import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { billingSituations, businessBilling } from '@/server/domain/platform/billing/queries'
import { resolvePublicPage } from '@/server/domain/platform/billing/public-page'
import { updatePaymentDueOrValue } from '@/server/domain/platform/billing/payment-actions'
import { activateSubscription, cancelSubscription } from '@/server/domain/platform/billing/subscriptions'
import { changeTrial, trialsToWatch } from '@/server/domain/platform/billing/trial'
import { createBusiness } from '@/server/domain/platform/businesses'
import { setIntegrationsForTests } from '@/server/integrations'
import { dbDateToLocal, localToDbDate } from '@/server/time'
import { conectarAsaasFalso } from '../setup/billing'
import { resetDb } from '../setup/db'
import { domainError } from '../setup/expect'
import { makeBusiness, makePlan, makePlatformAdmin, makeUser } from '../setup/factories'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

const NOW = new Date('2026-12-07T15:00:00Z')
const DEPOIS = new Date('2027-01-07T15:00:00Z')
let admin: PlatformAdminActor

const fim = async (id: string) => {
  const d = (await prisma.business.findUniqueOrThrow({ where: { id } })).trialEndsOn
  return d === null ? null : dbDateToLocal(d)
}
const versao = async (id: string) => (await prisma.business.findUniqueOrThrow({ where: { id } })).version
const mudar = async (id: string, period: Parameters<typeof changeTrial>[2]['period'], lastFreeDay?: string, now = NOW) =>
  changeTrial(admin, id, { period, ...(lastFreeDay ? { lastFreeDay } : {}) }, await versao(id), now)

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
})
afterEach(() => setIntegrationsForTests(null))

describe('criar a conta com teste', () => {
  const entrada = (slug: string, trial?: Parameters<typeof createBusiness>[1]['trial']) => ({ name: 'Pata', slug, niche: 'PET' as const, owner: { name: 'Ana', email: `${slug}@exemplo.test` }, ...(trial ? { trial } : {}) })

  test('grava o dia em que a cobrança começa, no dia de São Paulo, e audita', async () => {
    // 01:00 UTC do dia 1 ainda é 31 de janeiro em São Paulo.
    const r = await createBusiness(admin, entrada('um-mes', { period: 'month' }), new Date('2027-02-01T01:00:00Z'))
    expect(r.trialEndsOn).toBe('2027-02-28')
    expect(await fim(r.business.id)).toBe('2027-02-28')
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'business.created', targetId: r.business.id } })
    expect(log.metadata).toMatchObject({ trialEndsOn: '2027-02-28' })
  })

  test('sem teste fica nulo e data inválida não cria a conta', async () => {
    expect(await fim((await createBusiness(admin, entrada('sem', { period: 'none' }), NOW)).business.id)).toBeNull()
    for (const lastFreeDay of ['', '2026-12-06', '2027-12-08', '9999-12-31']) {
      expect((await domainError(createBusiness(admin, entrada('ruim', { period: 'date', lastFreeDay }), NOW))).fields).toHaveProperty(['trial.lastFreeDay'])
    }
    expect(await prisma.business.count({ where: { slug: 'ruim' } })).toBe(0)
  })
})

describe('mudar o teste', () => {
  test('dar conta de hoje, estender soma ao fim, encerrar acaba hoje e retirar limpa; tudo auditado', async () => {
    const b = await makeBusiness()
    expect(await mudar(b.id, 'days7')).toEqual({ trialEndsOn: '2026-12-14' })
    expect(await mudar(b.id, 'month')).toEqual({ trialEndsOn: '2027-01-14' })
    expect(await mudar(b.id, 'date', '2026-12-09')).toEqual({ trialEndsOn: '2026-12-10' })
    expect(await mudar(b.id, 'end')).toEqual({ trialEndsOn: '2026-12-07' })
    // Acabado: os tamanhos voltam a contar de hoje.
    expect(await mudar(b.id, 'days15')).toEqual({ trialEndsOn: '2026-12-22' })
    expect(await mudar(b.id, 'none')).toEqual({ trialEndsOn: null })
    expect(await fim(b.id)).toBeNull()
    const acoes = await prisma.auditLog.groupBy({ by: ['action'], where: { businessId: b.id }, _count: true, orderBy: { action: 'asc' } })
    expect(acoes.map((a) => [a.action, a._count])).toEqual([['billing.trial_ended', 1], ['billing.trial_removed', 1], ['billing.trial_set', 4]])
  })

  test('recusa versão velha, admin inativo, conta arquivada, encerrar sem teste, data fora e mais de 1 ano', async () => {
    const b = await makeBusiness()
    expect((await domainError(changeTrial(admin, b.id, { period: 'days7' }, 99, NOW))).reason).toBe('stale_version')
    expect((await domainError(changeTrial(admin, 'x', { period: 'days7' }, 1, NOW))).code).toBe('not_found')
    expect((await domainError(mudar(b.id, 'end'))).reason).toBe('billing_invalid_state')
    expect((await domainError(mudar(b.id, 'date', '2026-12-01'))).fields).toHaveProperty('lastFreeDay')
    expect((await domainError(mudar(b.id, 'date', '9999-12-31'))).fields).toHaveProperty('lastFreeDay')
    await prisma.business.update({ where: { id: b.id }, data: { trialEndsOn: localToDbDate('2027-12-01') } })
    expect((await domainError(mudar(b.id, 'days15'))).fields).toHaveProperty('period')
    const arquivada = await makeBusiness({ status: 'ARCHIVED' })
    expect((await domainError(mudar(arquivada.id, 'days7'))).reason).toBe('billing_invalid_state')
    await prisma.platformAdmin.update({ where: { id: admin.adminId }, data: { active: false } })
    await expect(mudar(b.id, 'none')).rejects.toThrow()
    expect(await fim(b.id)).toBe('2027-12-01')
  })
})

describe('cobrança durante o teste', () => {
  test('recusa vencimento antes do fim, aceita o dia do fim, trava o teste e a página pública avisa', async () => {
    const fake = await conectarAsaasFalso()
    const plano = await makePlan()
    const b = await makeBusiness({ trialEndsOn: localToDbDate('2027-01-07') })
    const ativar = (firstDueDate: string) => activateSubscription(admin, b.id, { planId: plano.id, planVersion: 1, firstDueDate, document: '12345678909', businessVersion: 1 }, NOW)
    const e = await domainError(ativar('2027-01-06'))
    expect(e.fields?.firstDueDate).toBe('A conta está em teste grátis. Escolha um vencimento a partir de 07/01/2027.')
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).document).toBeNull()
    expect(fake.calls.filter((c) => c.op === 'createSubscription')).toHaveLength(0)

    const { subscriptionId } = await ativar('2027-01-07')
    expect((await domainError(mudar(b.id, 'days7'))).reason).toBe('billing_already_active')
    expect((await billingSituations(admin, [b.id], NOW))[b.id]).toEqual({ kind: 'trial', days: 31, lastFreeDay: '2027-01-06' })

    const { publicToken } = await prisma.billingCustomer.findUniqueOrThrow({ where: { businessId: b.id } })
    expect(await resolvePublicPage(publicToken, NOW)).toMatchObject({ state: 'em_dia', trial: { lastFreeDay: '2027-01-06', firstDueDate: '2027-01-07' } })
    expect(await resolvePublicPage(publicToken, new Date('2027-01-03T15:00:00Z'))).toMatchObject({ state: 'pagar', trial: { firstDueDate: '2027-01-07' } })
    expect(await resolvePublicPage(publicToken, DEPOIS)).toMatchObject({ state: 'pagar', trial: null })
    // Acabou com cobrança gerada: não há nada a acompanhar.
    expect((await businessBilling(admin, b.id, DEPOIS)).trial).toBeNull()

    // Cancelada ainda no teste: quando ele acabar, falta gerar a cobrança.
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: subscriptionId } })
    await cancelSubscription(admin, subscriptionId, { version: sub.version }, NOW)
    expect((await businessBilling(admin, b.id, DEPOIS)).trial).toMatchObject({ state: 'ended' })
    // Cancelada depois do fim do teste: a conta já passou pela cobrança.
    await prisma.billingSubscription.update({ where: { id: subscriptionId }, data: { canceledAt: DEPOIS } })
    expect((await billingSituations(admin, [b.id], DEPOIS))[b.id]).toEqual({ kind: 'none', days: null })
  })

  test('alterar o vencimento do mês não passa por cima do teste; o dia do fim vale, e o valor sozinho também', async () => {
    const fake = await conectarAsaasFalso()
    const plano = await makePlan()
    const b = await makeBusiness({ document: '12345678909', trialEndsOn: localToDbDate('2027-01-07') })
    await activateSubscription(admin, b.id, { planId: plano.id, planVersion: 1, firstDueDate: '2027-01-11', businessVersion: 1 }, NOW)
    const mes = async () => prisma.billingPayment.findFirstOrThrow({ where: { businessId: b.id }, orderBy: { dueDate: 'asc' } })
    const alterar = async (i: { dueDate?: string; valueCents?: number }) => updatePaymentDueOrValue(admin, (await mes()).id, { ...i, version: (await mes()).version }, NOW)
    expect((await domainError(alterar({ dueDate: '2027-01-06' }))).fields?.dueDate).toBe('A conta está em teste grátis. Escolha um vencimento a partir de 07/01/2027.')
    expect(fake.calls.filter((c) => c.op === 'updatePayment')).toHaveLength(0)
    await alterar({ valueCents: 5000 })
    await alterar({ dueDate: '2027-01-07' })
    expect(dbDateToLocal((await mes()).dueDate)).toBe('2027-01-07')
  })

  test('primeiro vencimento já pago: a página não fala mais em primeira cobrança', async () => {
    await conectarAsaasFalso()
    const plano = await makePlan()
    const b = await makeBusiness({ document: '12345678909', trialEndsOn: localToDbDate('2027-01-07') })
    const { subscriptionId } = await activateSubscription(admin, b.id, { planId: plano.id, planVersion: 1, firstDueDate: '2027-01-07', businessVersion: 1 }, NOW)
    await prisma.billingPayment.updateMany({ where: { subscriptionId }, data: { status: 'RECEIVED', paidAt: new Date('2026-11-01T12:00:00Z') } })
    const { publicToken } = await prisma.billingCustomer.findUniqueOrThrow({ where: { businessId: b.id } })
    expect(await resolvePublicPage(publicToken, NOW)).toMatchObject({ state: 'em_dia', trial: { firstDueDate: null } })
  })
})

test('acompanhar: os acabados nunca tomam a vaga dos que vão acabar, e o total diz quantos ficaram de fora', async () => {
  await prisma.business.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ name: `Velha ${i}`, slug: `velha-${i}`, trialEndsOn: localToDbDate('2026-10-01') })) })
  await makeBusiness({ name: 'Acaba amanhã', trialEndsOn: localToDbDate('2026-12-08') })
  const r = await trialsToWatch(admin, NOW)
  expect([r.rows[0]?.businessName, r.rows.length, r.total]).toEqual(['Acaba amanhã', 50, 51])
})

test('acompanhar: os que acabam em até 7 dias e depois os que acabaram sem cobrança', async () => {
  const com = (name: string, ate: string, extra = {}) => makeBusiness({ name, trialEndsOn: localToDbDate(ate), ...extra })
  const acabou = await com('Acabou', '2026-12-01')
  await com('Em 7 dias', '2026-12-14')
  await com('Em 8 dias', '2026-12-15')
  await com('Arquivada', '2026-12-01', { status: 'ARCHIVED' })
  const cobrada = await com('Cobrada', '2026-12-02')
  await prisma.billingSubscription.create({ data: { businessId: cobrada.id, status: 'ACTIVE', valueCents: 1, firstDueDate: localToDbDate('2026-12-02'), method: 'PIX' } })
  const dona = await makeUser({ name: 'Rita', phone: '5511987654321' })
  await prisma.membership.create({ data: { businessId: acabou.id, userId: dona.id, role: 'OWNER' } })
  const { rows: linhas, total } = await trialsToWatch(admin, NOW)
  expect(total).toBe(2)
  expect(linhas.map((l) => [l.businessName, l.state, l.daysLeft, l.billed])).toEqual([['Em 7 dias', 'active', 7, false], ['Acabou', 'ended', 0, false]])
  expect(linhas[1]?.owner).toMatchObject({ name: 'Rita', phone: '5511987654321' })
  expect((await billingSituations(admin, [acabou.id], NOW))[acabou.id]).toEqual({ kind: 'trial_ended', days: null, lastFreeDay: '2026-11-30' })
  await expect(trialsToWatch({ kind: 'system' } as unknown as PlatformAdminActor, NOW)).rejects.toThrow()
})
