import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { markReminder } from '@/server/domain/platform/billing/reminder-actions'
import { setIntegrationsForTests } from '@/server/integrations'
import { resetDb } from '../setup/db'
import { cenaCobranca, type CenaCobranca } from '../setup/billing'
import { domainError } from '../setup/expect'
import { makePlatformAdmin } from '../setup/factories'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

// Vencimento em 10/12/2026: OVERDUE_2 (5 dias) cai em 15/12.
const NOW = new Date('2026-12-16T15:00:00Z')
const CRIADO = new Date('2026-12-01T12:00:00Z')

let admin: PlatformAdminActor
let adminId: string
let c: CenaCobranca

const etapas = async () =>
  (await prisma.billingReminder.findMany({ where: { paymentId: c.paymentId }, orderBy: { step: 'asc' } })).map((r) => `${r.step}:${r.status}:${r.skipReason ?? ''}`).sort()

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  adminId = a.id
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
  c = await cenaCobranca()
  await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { createdAt: CRIADO } })
})
afterEach(() => setIntegrationsForTests(null))

describe('markReminder', () => {
  test('a etapa mais recente enviada marca as anteriores como superseded', async () => {
    await markReminder(admin, c.paymentId, { step: 'OVERDUE_2', status: 'SENT' }, NOW)
    expect(await etapas()).toEqual(['BEFORE:SKIPPED:superseded', 'DUE_TODAY:SKIPPED:superseded', 'OVERDUE_1:SKIPPED:superseded', 'OVERDUE_2:SENT:'])
    const r = await prisma.billingReminder.findFirstOrThrow({ where: { paymentId: c.paymentId, step: 'OVERDUE_2' } })
    expect(r).toMatchObject({ businessId: c.business.id, adminId })
    expect(await prisma.auditLog.count({ where: { action: 'billing.reminder_sent' } })).toBe(1)
  })

  test('repetir não dá erro nem duplica', async () => {
    await markReminder(admin, c.paymentId, { step: 'OVERDUE_2', status: 'SENT' }, NOW)
    await markReminder(admin, c.paymentId, { step: 'OVERDUE_2', status: 'SENT' }, NOW)
    await markReminder(admin, c.paymentId, { step: 'OVERDUE_2', status: 'SKIPPED' }, NOW)
    expect(await prisma.billingReminder.count({ where: { paymentId: c.paymentId } })).toBe(4)
    expect(await prisma.auditLog.count({ where: { action: { startsWith: 'billing.reminder_' } } })).toBe(1)
  })

  test('pular grava SKIPPED/manual', async () => {
    await markReminder(admin, c.paymentId, { step: 'OVERDUE_2', status: 'SKIPPED' }, NOW)
    expect(await etapas()).toContain('OVERDUE_2:SKIPPED:manual')
    expect(await prisma.auditLog.count({ where: { action: 'billing.reminder_skipped' } })).toBe(1)
  })

  test('etapa que não é a mais recente devida não supera as outras', async () => {
    await markReminder(admin, c.paymentId, { step: 'BEFORE', status: 'SENT' }, NOW)
    expect(await etapas()).toEqual(['BEFORE:SENT:'])
  })

  test('etapa fora da lista e mês inexistente', async () => {
    expect((await domainError(markReminder(admin, c.paymentId, { step: 'NOPE' as never, status: 'SENT' }, NOW))).code).toBe('validation')
    expect((await domainError(markReminder(admin, '00000000-0000-4000-8000-000000000000', { step: 'PAID', status: 'SENT' }, NOW))).code).toBe('not_found')
  })

  describe('etapas que o mês não aceita', () => {
    const passos = ['BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3'] as const

    test.each(['CANCELED', 'REFUNDED', 'CHARGEBACK', 'RECEIVED', 'RECEIVED_IN_CASH'] as const)('etapa por tempo em mês %s: billing_invalid_state', async (status) => {
      await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status } })
      for (const step of passos) expect((await domainError(markReminder(admin, c.paymentId, { step, status: 'SENT' }, NOW))).reason).toBe('billing_invalid_state')
      expect(await etapas()).toEqual([])
    })

    test.each(['PENDING', 'OVERDUE', 'CANCELED', 'REFUNDED', 'CHARGEBACK'] as const)('PAID em mês %s: billing_invalid_state', async (status) => {
      await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status } })
      expect((await domainError(markReminder(admin, c.paymentId, { step: 'PAID', status: 'SENT' }, NOW))).reason).toBe('billing_invalid_state')
      expect(await etapas()).toEqual([])
    })

    test('PAID em mês pago é aceita', async () => {
      await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status: 'RECEIVED', paidAt: NOW } })
      await markReminder(admin, c.paymentId, { step: 'PAID', status: 'SENT' }, NOW)
      expect(await etapas()).toEqual(['PAID:SENT:'])
    })

    test('etapa futura de mês em aberto é aceita (mensagem avulsa)', async () => {
      await markReminder(admin, c.paymentId, { step: 'OVERDUE_3', status: 'SENT' }, new Date('2026-12-07T15:00:00Z'))
      expect(await etapas()).toContain('OVERDUE_3:SENT:')
    })
  })
})
