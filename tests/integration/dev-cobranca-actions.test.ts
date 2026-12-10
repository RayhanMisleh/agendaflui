import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { billingSituations } from '@/server/domain/platform/billing/queries'
import { setIntegrationsForTests } from '@/server/integrations'
import { localToDbDate } from '@/server/time'
import { resetDb } from '../setup/db'
import { cenaCobranca } from '../setup/billing'
import { makePlatformAdmin } from '../setup/factories'

const guards = vi.hoisted(() => ({ requirePlatformAdmin: vi.fn() }))
vi.mock('@/server/auth/guards', () => guards)
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }))
vi.mock('next/cache', () => cache)


const NOW = new Date('2026-12-07T15:00:00Z')
let admin: Extract<Actor, { kind: 'platform_admin' }>

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  await resetDb()
  const a = await makePlatformAdmin()
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
  guards.requirePlatformAdmin.mockResolvedValue(admin)
})
afterEach(() => {
  vi.useRealTimers()
  guards.requirePlatformAdmin.mockReset()
  cache.revalidatePath.mockReset()
  setIntegrationsForTests(null)
})

describe('coluna Mensalidade em Contas', () => {
  test('a loja da cena com o mês vencido há 12 dias vem como "overdue" com 12 dias, numa consulta só para as lojas da página', async () => {
    const c = await cenaCobranca()
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { dueDate: localToDbDate('2026-11-25'), originalDueDate: localToDbDate('2026-11-25') } })
    const situacoes = await billingSituations(admin, [c.business.id], NOW)
    expect(situacoes[c.business.id]).toEqual({ kind: 'overdue', days: 12 })
  })
})
