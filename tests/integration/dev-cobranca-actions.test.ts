import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { billingSituations, reminderQueue } from '@/server/domain/platform/billing/queries'
import { setIntegrationsForTests } from '@/server/integrations'
import { localToDbDate } from '@/server/time'
import type { FormState } from '@/app/_lib/form-state'
import { resetDb } from '../setup/db'
import { cenaCobranca } from '../setup/billing'
import { makePlatformAdmin } from '../setup/factories'

const guards = vi.hoisted(() => ({ requirePlatformAdmin: vi.fn() }))
vi.mock('@/server/auth/guards', () => guards)
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }))
vi.mock('next/cache', () => cache)

import { marcarAviso } from '@/app/dev/(app)/cobranca/actions'

const NOW = new Date('2026-12-07T15:00:00Z')
const ini = { ok: false, message: null, fields: {}, values: {} } as FormState<Record<string, string>> as never

function form(campos: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(campos)) fd.set(k, v)
  return fd
}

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

describe('marcarAviso', () => {
  test('"Marcar como enviado" grava a etapa, tira a linha da fila e revalida as telas', async () => {
    const c = await cenaCobranca()
    const antes = await reminderQueue(admin, NOW)
    expect(antes.map((r) => [r.paymentId, r.step])).toEqual([[c.paymentId, 'BEFORE']])
    const r = await marcarAviso(ini, form({ paymentId: c.paymentId, step: 'BEFORE', status: 'SENT' }))
    expect(r).toMatchObject({ ok: true, message: 'Aviso marcado como enviado.' })
    expect(await reminderQueue(admin, NOW)).toEqual([])
    expect(await prisma.billingReminder.findMany({ where: { paymentId: c.paymentId }, select: { step: true, status: true } })).toEqual([{ step: 'BEFORE', status: 'SENT' }])
    expect(cache.revalidatePath).toHaveBeenCalledWith('/dev/cobranca')
    expect(cache.revalidatePath).toHaveBeenCalledWith('/dev')
  })

  test('"Pular" grava SKIPPED/manual e a linha também sai da fila', async () => {
    const c = await cenaCobranca()
    const r = await marcarAviso(ini, form({ paymentId: c.paymentId, step: 'BEFORE', status: 'SKIPPED' }))
    expect(r).toMatchObject({ ok: true, message: 'Aviso pulado.' })
    expect(await reminderQueue(admin, NOW)).toEqual([])
    expect(await prisma.billingReminder.findFirstOrThrow({ where: { paymentId: c.paymentId } })).toMatchObject({ status: 'SKIPPED', skipReason: 'manual' })
  })

  test('repetir o mesmo aviso não dá erro nem duplica', async () => {
    const c = await cenaCobranca()
    const campos = { paymentId: c.paymentId, step: 'BEFORE', status: 'SENT' }
    expect((await marcarAviso(ini, form(campos))).ok).toBe(true)
    expect((await marcarAviso(ini, form(campos))).ok).toBe(true)
    expect(await prisma.billingReminder.count({ where: { paymentId: c.paymentId } })).toBe(1)
  })

  test('etapa ou situação inventada e mês que não existe: erro, nada gravado e nada revalidado', async () => {
    const c = await cenaCobranca()
    const etapa = await marcarAviso(ini, form({ paymentId: c.paymentId, step: 'XYZ', status: 'SENT' }))
    expect(etapa.ok).toBe(false)
    expect(etapa.fields).toHaveProperty('step')
    const situacao = await marcarAviso(ini, form({ paymentId: c.paymentId, step: 'BEFORE', status: 'DONE' }))
    expect(situacao.fields).toHaveProperty('status')
    const sumido = await marcarAviso(ini, form({ paymentId: '00000000-0000-4000-8000-000000000000', step: 'BEFORE', status: 'SENT' }))
    expect(sumido).toMatchObject({ ok: false, message: 'Mensalidade não encontrada.' })
    expect(await prisma.billingReminder.count()).toBe(0)
    expect(cache.revalidatePath).not.toHaveBeenCalled()
  })

  test('etapa de agradecimento em mês em aberto é recusada com a mensagem do domínio', async () => {
    const c = await cenaCobranca()
    const r = await marcarAviso(ini, form({ paymentId: c.paymentId, step: 'PAID', status: 'SENT' }))
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/pago|paga/i)
    expect(await prisma.billingReminder.count()).toBe(0)
  })

  test('sem sessão de admin a ação não roda', async () => {
    const c = await cenaCobranca()
    guards.requirePlatformAdmin.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(marcarAviso(ini, form({ paymentId: c.paymentId, step: 'BEFORE', status: 'SENT' }))).rejects.toThrow('NEXT_REDIRECT')
    expect(await prisma.billingReminder.count()).toBe(0)
  })
})

describe('coluna Mensalidade em Contas', () => {
  test('a loja da cena com o mês vencido há 12 dias vem como "overdue" com 12 dias, numa consulta só para as lojas da página', async () => {
    const c = await cenaCobranca()
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { dueDate: localToDbDate('2026-11-25'), originalDueDate: localToDbDate('2026-11-25') } })
    const situacoes = await billingSituations(admin, [c.business.id], NOW)
    expect(situacoes[c.business.id]).toEqual({ kind: 'overdue', days: 12 })
  })
})
