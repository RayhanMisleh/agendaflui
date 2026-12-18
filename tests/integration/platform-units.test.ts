import { beforeEach, describe, expect, test } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { listBusinesses } from '@/server/domain/platform/businesses'
import { archiveUnitAsAdmin, createUnitAsAdmin, getUnitsAsAdmin, reorderUnitsAsAdmin, setFranchiseAsAdmin, updateUnitAsAdmin } from '@/server/domain/platform/units'
import { resetDb } from '../setup/db'
import { domainError } from '../setup/expect'
import { makeBusiness, makePlatformAdmin } from '../setup/factories'

type Admin = Extract<Actor, { kind: 'platform_admin' }>
let admin: Admin
let businessId: string

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
  businessId = (await makeBusiness()).id
})

describe('unidades pelo painel dev', () => {
  test('cria, edita, reordena, arquiva e marca franquia, tudo auditado como admin', async () => {
    await setFranchiseAsAdmin(admin, businessId, true)
    const a = await createUnitAsAdmin(admin, businessId, { name: 'Batel', city: 'Curitiba' })
    const b = await createUnitAsAdmin(admin, businessId, { name: 'Água Verde' })
    await updateUnitAsAdmin(admin, businessId, b.id, { phone: '41999990001' })
    await reorderUnitsAsAdmin(admin, businessId, [b.id, a.id])
    const s = await getUnitsAsAdmin(admin, businessId)
    expect(s).toMatchObject({ isFranchise: true, multi: true })
    expect(s.units.map((u) => u.name)).toEqual(['Água Verde', 'Batel'])
    expect(s.units[0]?.phoneLabel).toBe('(41) 99999-0001')
    await archiveUnitAsAdmin(admin, businessId, a.id)
    expect((await getUnitsAsAdmin(admin, businessId)).multi).toBe(false)
    const log = await prisma.auditLog.findMany({ where: { businessId, actorType: 'PLATFORM_ADMIN' } })
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(['business.franchise_set', 'unit.created', 'unit.updated', 'unit.reordered', 'unit.archived']))
  })

  test('não mexe em conta de outra: a unidade precisa ser desta conta', async () => {
    const outra = (await makeBusiness()).id
    const u = await createUnitAsAdmin(admin, outra, { name: 'Centro' })
    expect((await domainError(updateUnitAsAdmin(admin, businessId, u.id, { name: 'X' }))).code).toBe('not_found')
  })

  test('a lista de contas traz unidades ativas e franquia', async () => {
    await createUnitAsAdmin(admin, businessId, { name: 'Batel' })
    await createUnitAsAdmin(admin, businessId, { name: 'Centro' })
    await setFranchiseAsAdmin(admin, businessId, true)
    const linha = (await listBusinesses(admin)).items.find((i) => i.id === businessId)
    expect(linha).toMatchObject({ unitCount: 2, isFranchise: true })
  })

  test('quem não é admin ativo é recusado', async () => {
    const inativo = await makePlatformAdmin({ active: false })
    expect((await domainError(createUnitAsAdmin({ kind: 'platform_admin', adminId: inativo.id, name: inativo.name }, businessId, { name: 'A' }))).code).toBe('forbidden')
  })
})
