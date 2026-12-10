import { beforeEach, describe, expect, test } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { attachPlan, createPlan, deletePlan, listPlans, setPlanActive, updatePlan } from '@/server/domain/platform/billing/plans'
import type { PlanInput } from '@/server/domain/platform/billing/plans'
import { createBusiness } from '@/server/domain/platform/businesses'
import { resetDb } from '../setup/db'
import { domainError } from '../setup/expect'
import { makeBusiness, makePlan, makePlatformAdmin } from '../setup/factories'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

let admin: PlatformAdminActor

const entrada = (o: Partial<PlanInput> = {}): PlanInput => ({ name: 'Mensal', description: '', valueCents: 11900, cycle: 'MONTHLY', method: 'PIX_CARD', commitmentMonths: 0, ...o })

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
})

describe('planos: criar, editar, listar', () => {
  test('cria no fim da ordem, com descrição vazia virando nula, e audita sem os valores', async () => {
    const a = await createPlan(admin, entrada())
    const b = await createPlan(admin, entrada({ name: 'Anual', cycle: 'YEARLY', valueCents: 89000, commitmentMonths: 12 }))
    expect(a).toMatchObject({ name: 'Mensal', description: null, active: true, displayOrder: 1, version: 1, accounts: 0 })
    expect(b.displayOrder).toBe(2)
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'billing.plan_created', targetId: a.id } })
    expect(Object.keys(log.metadata as object)).toEqual(['fields'])
    expect((await listPlans(admin)).map((p) => p.name)).toEqual(['Mensal', 'Anual'])
  })

  test('valida valor, ciclo, forma, fidelidade e nome', async () => {
    const e = await domainError(createPlan(admin, entrada({ name: ' ', valueCents: 0, commitmentMonths: 37, cycle: 'X' as never, method: 'Y' as never })))
    expect(e.code).toBe('validation')
    for (const campo of ['name', 'valueCents', 'commitmentMonths', 'cycle', 'method']) expect(e.fields).toHaveProperty(campo)
  })

  test('nome repetido (sem diferenciar maiúsculas) é erro no campo name', async () => {
    await createPlan(admin, entrada())
    const e = await domainError(createPlan(admin, entrada({ name: 'MENSAL' })))
    expect(e.fields).toHaveProperty('name')
  })

  test('editar confere a versão e a incrementa; versão velha é conflito; id que não existe é not_found', async () => {
    const p = await createPlan(admin, entrada())
    const novo = await updatePlan(admin, p.id, entrada({ valueCents: 12900 }), p.version)
    expect(novo).toMatchObject({ valueCents: 12900, version: 2 })
    expect((await domainError(updatePlan(admin, p.id, entrada(), p.version))).reason).toBe('stale_version')
    expect((await domainError(updatePlan(admin, '00000000-0000-4000-8000-000000000000', entrada(), 1))).code).toBe('not_found')
  })

  test('editar o plano não mexe na cobrança que já foi gerada (a cópia fica)', async () => {
    const p = await createPlan(admin, entrada())
    const b = await makeBusiness({ billingPlanId: p.id })
    const sub = await prisma.billingSubscription.create({
      data: { businessId: b.id, status: 'ACTIVE', valueCents: 11900, firstDueDate: new Date('2026-12-10'), method: 'PIX_CARD', planId: p.id, planName: 'Mensal' },
    })
    await updatePlan(admin, p.id, entrada({ name: 'Mensal novo', valueCents: 15000 }), p.version)
    expect(await prisma.billingSubscription.findUniqueOrThrow({ where: { id: sub.id } })).toMatchObject({ valueCents: 11900, planName: 'Mensal' })
  })

  test('listar conta as contas de cada plano e activeOnly esconde os desativados', async () => {
    const p = await createPlan(admin, entrada())
    await createPlan(admin, entrada({ name: 'Antigo' }))
    await makeBusiness({ billingPlanId: p.id })
    await makeBusiness({ billingPlanId: p.id })
    const antigo = (await listPlans(admin)).find((x) => x.name === 'Antigo')!
    await setPlanActive(admin, antigo.id, false, antigo.version)
    expect((await listPlans(admin)).find((x) => x.id === p.id)?.accounts).toBe(2)
    expect((await listPlans(admin, { activeOnly: true })).map((x) => x.name)).toEqual(['Mensal'])
  })

  test('só administrador ativo', async () => {
    const intruso = { kind: 'system' } as unknown as PlatformAdminActor
    await expect(listPlans(intruso)).rejects.toThrow()
    await expect(createPlan(intruso, entrada())).rejects.toThrow()
    await prisma.platformAdmin.update({ where: { id: admin.adminId }, data: { active: false } })
    await expect(createPlan(admin, entrada())).rejects.toThrow()
    expect(await prisma.billingPlan.count()).toBe(0)
  })
})

describe('planos: desativar e apagar', () => {
  test('desativar e reativar conferem a versão e auditam', async () => {
    const p = await createPlan(admin, entrada())
    const off = await setPlanActive(admin, p.id, false, p.version)
    expect(off).toMatchObject({ active: false, version: 2 })
    expect((await domainError(setPlanActive(admin, p.id, true, p.version))).reason).toBe('stale_version')
    await setPlanActive(admin, p.id, true, off.version)
    expect(await prisma.auditLog.count({ where: { action: { in: ['billing.plan_deactivated', 'billing.plan_activated'] } } })).toBe(2)
  })

  test('apagar plano sem uso apaga; com conta anexada ou cobrança ligada é plan_in_use', async () => {
    const livre = await createPlan(admin, entrada({ name: 'Livre' }))
    await deletePlan(admin, livre.id)
    expect(await prisma.billingPlan.count({ where: { id: livre.id } })).toBe(0)

    const comConta = await createPlan(admin, entrada({ name: 'Com conta' }))
    await makeBusiness({ billingPlanId: comConta.id })
    expect((await domainError(deletePlan(admin, comConta.id))).reason).toBe('plan_in_use')

    const comCobranca = await createPlan(admin, entrada({ name: 'Com cobrança' }))
    const b = await makeBusiness()
    await prisma.billingSubscription.create({ data: { businessId: b.id, status: 'CANCELED', valueCents: 9900, firstDueDate: new Date('2026-12-10'), method: 'PIX', planId: comCobranca.id, planName: 'x' } })
    expect((await domainError(deletePlan(admin, comCobranca.id))).reason).toBe('plan_in_use')
    expect(await prisma.billingPlan.count()).toBe(2)
    expect((await domainError(deletePlan(admin, livre.id))).code).toBe('not_found')
  })
})

describe('plano da conta', () => {
  test('anexar grava e incrementa a versão da conta; soltar volta a nulo', async () => {
    const p = await makePlan()
    const b = await makeBusiness()
    await attachPlan(admin, b.id, p.id, b.version)
    const depois = await prisma.business.findUniqueOrThrow({ where: { id: b.id } })
    expect(depois).toMatchObject({ billingPlanId: p.id, version: b.version + 1 })
    await attachPlan(admin, b.id, null, depois.version)
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).billingPlanId).toBeNull()
    expect(await prisma.auditLog.count({ where: { businessId: b.id, action: { in: ['billing.plan_attached', 'billing.plan_detached'] } } })).toBe(2)
  })

  test('plano desativado não pode ser anexado, mas o que já está anexado continua valendo; versão velha é conflito', async () => {
    const off = await makePlan({ active: false })
    const b = await makeBusiness()
    expect((await domainError(attachPlan(admin, b.id, off.id, b.version))).fields).toHaveProperty('planId')
    const on = await makePlan()
    expect((await domainError(attachPlan(admin, b.id, on.id, 99))).reason).toBe('stale_version')
    const c = await makeBusiness({ billingPlanId: off.id })
    await attachPlan(admin, c.id, off.id, c.version)
    expect((await prisma.business.findUniqueOrThrow({ where: { id: c.id } })).billingPlanId).toBe(off.id)
    expect((await domainError(attachPlan(admin, '00000000-0000-4000-8000-000000000000', on.id, 1))).code).toBe('not_found')
    expect((await domainError(attachPlan(admin, b.id, '00000000-0000-4000-8000-000000000000', b.version))).code).toBe('not_found')
  })

  test('criar conta já com plano ativo grava o plano; inativo é recusado e nada é criado', async () => {
    const on = await makePlan()
    const off = await makePlan({ active: false })
    const base = { name: 'Pata Viva', slug: 'pata-viva', niche: 'PET' as const, owner: { name: 'Marina Duarte', email: 'marina@exemplo.test' } }
    const e = await domainError(createBusiness(admin, { ...base, planId: off.id }))
    expect(e.fields).toHaveProperty('planId')
    expect(await prisma.business.count()).toBe(0)
    const r = await createBusiness(admin, { ...base, planId: on.id })
    expect((await prisma.business.findUniqueOrThrow({ where: { id: r.business.id } })).billingPlanId).toBe(on.id)
  })
})
