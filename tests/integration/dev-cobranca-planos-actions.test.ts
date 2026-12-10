import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { prisma } from '@/server/db/client'
import type { FormState } from '@/app/_lib/form-state'
import { resetDb } from '../setup/db'
import { makeBusiness, makePlan, makePlatformAdmin } from '../setup/factories'

const guards = vi.hoisted(() => ({ requirePlatformAdmin: vi.fn() }))
vi.mock('@/server/auth/guards', () => guards)
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }))
vi.mock('next/cache', () => cache)

import { apagarPlano, criarPlano, editarPlano, trocarSituacaoDoPlano } from '@/app/dev/(app)/cobranca/actions'

const ini = { ok: false, message: null, fields: {}, values: {} } as FormState<Record<string, string>> as never
const PLANO = { name: 'Anual à vista', description: 'Pagamento único', value: '890,00', cycle: 'YEARLY', method: 'PIX_CARD', commitmentMonths: '12' }

function form(campos: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(campos)) fd.set(k, v)
  return fd
}

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  guards.requirePlatformAdmin.mockResolvedValue({ kind: 'platform_admin', adminId: a.id, name: a.name })
})
afterEach(() => {
  guards.requirePlatformAdmin.mockReset()
  cache.revalidatePath.mockReset()
})

describe('criarPlano', () => {
  test('"890,00" vira 89000 centavos, o plano nasce ativo e a página revalida', async () => {
    const r = await criarPlano(ini, form(PLANO))
    expect(r).toMatchObject({ ok: true, message: 'Plano criado.' })
    expect(await prisma.billingPlan.findFirstOrThrow()).toMatchObject({ name: 'Anual à vista', valueCents: 89000, cycle: 'YEARLY', method: 'PIX_CARD', commitmentMonths: 12, active: true })
    expect(cache.revalidatePath).toHaveBeenCalledWith('/dev/cobranca')
  })

  test('fidelidade em branco vale 0', async () => {
    await criarPlano(ini, form({ ...PLANO, commitmentMonths: '' }))
    expect((await prisma.billingPlan.findFirstOrThrow()).commitmentMonths).toBe(0)
  })

  test('valor ilegível, fidelidade acima de 36 e nome repetido: erro no campo certo e nada criado', async () => {
    const valor = await criarPlano(ini, form({ ...PLANO, value: 'abc' }))
    expect(valor.ok).toBe(false)
    expect(valor.fields).toHaveProperty('value')
    expect((await criarPlano(ini, form({ ...PLANO, commitmentMonths: '40' }))).fields).toHaveProperty('commitmentMonths')
    expect((await criarPlano(ini, form({ ...PLANO, value: '0' }))).fields).toHaveProperty('value')
    expect(await prisma.billingPlan.count()).toBe(0)
    await criarPlano(ini, form({ ...PLANO, name: 'Mensal' }))
    expect((await criarPlano(ini, form({ ...PLANO, name: 'MENSAL' }))).fields).toHaveProperty('name')
  })

  test('sem sessão de admin a ação não roda', async () => {
    guards.requirePlatformAdmin.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(criarPlano(ini, form(PLANO))).rejects.toThrow('NEXT_REDIRECT')
    expect(await prisma.billingPlan.count()).toBe(0)
  })
})

describe('editar, desativar e apagar', () => {
  test('editar grava e confere a versão', async () => {
    const p = await makePlan({ name: 'Mensal' })
    const r = await editarPlano(ini, form({ ...PLANO, planId: p.id, version: String(p.version) }))
    expect(r.ok).toBe(true)
    expect(await prisma.billingPlan.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ name: 'Anual à vista', valueCents: 89000, version: 2 })
    const velha = await editarPlano(ini, form({ ...PLANO, planId: p.id, version: String(p.version) }))
    expect(velha.ok).toBe(false)
    expect(velha.message).toMatch(/Recarregue/)
  })

  test('desativar e reativar', async () => {
    const p = await makePlan()
    expect((await trocarSituacaoDoPlano(ini, form({ planId: p.id, version: String(p.version), active: 'false' }))).message).toBe('Plano desativado.')
    expect((await prisma.billingPlan.findUniqueOrThrow({ where: { id: p.id } })).active).toBe(false)
    expect((await trocarSituacaoDoPlano(ini, form({ planId: p.id, version: '2', active: 'true' }))).message).toBe('Plano ativado.')
    expect((await prisma.billingPlan.findUniqueOrThrow({ where: { id: p.id } })).active).toBe(true)
  })

  test('apagar plano sem uso apaga; em uso é recusado com a orientação de desativar', async () => {
    const livre = await makePlan({ name: 'Livre' })
    const usado = await makePlan({ name: 'Usado' })
    await makeBusiness({ billingPlanId: usado.id })
    expect((await apagarPlano(ini, form({ planId: livre.id }))).ok).toBe(true)
    const r = await apagarPlano(ini, form({ planId: usado.id }))
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/Desative/)
    expect(await prisma.billingPlan.count()).toBe(1)
  })
})
