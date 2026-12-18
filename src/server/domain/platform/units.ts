import 'server-only'
import type { Actor } from '@/server/auth/actor'
import { createPlatformAdminContext } from '@/server/auth/context'
import { requireActiveAdmin } from '@/server/auth/platform-actor'
import { prisma } from '@/server/db/client'
import { lookupUnitPostalCode } from '@/server/domain/units/cep'
import type { UnitPostalCode } from '@/server/domain/units/cep'
import { archiveUnit, createUnit, getUnitSettings, reorderUnits, restoreUnit, setFranchise, updateUnit } from '@/server/domain/units/units'
import type { UnitInput, UnitView } from '@/server/domain/units/units'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

/**
 * As unidades de uma conta pelo painel dev: as MESMAS funções do dono (regras, validação e auditoria), com o admin como
 * autor. O contexto confere o admin; aqui só se confirma que ele segue ativo.
 */
async function comoAdmin<T>(actor: PlatformAdminActor, businessId: string, run: (ctx: Awaited<ReturnType<typeof createPlatformAdminContext>>) => Promise<T>): Promise<T> {
  const ctx = await createPlatformAdminContext({ businessId, actor })
  await requireActiveAdmin(prisma, actor)
  return run(ctx)
}

export const getUnitsAsAdmin = (
  actor: PlatformAdminActor,
  businessId: string,
): Promise<{
  isFranchise: boolean
  multi: boolean
  units: UnitView[]
  archived: UnitView[]
}> => comoAdmin(actor, businessId, (ctx) => getUnitSettings(ctx))

export const setFranchiseAsAdmin = (actor: PlatformAdminActor, businessId: string, value: boolean): Promise<void> =>
  comoAdmin(actor, businessId, (ctx) => setFranchise(ctx, value))

export const createUnitAsAdmin = (actor: PlatformAdminActor, businessId: string, input: UnitInput): Promise<UnitView> =>
  comoAdmin(actor, businessId, (ctx) => createUnit(ctx, input))

export const updateUnitAsAdmin = (actor: PlatformAdminActor, businessId: string, id: string, input: Partial<UnitInput>): Promise<UnitView> =>
  comoAdmin(actor, businessId, (ctx) => updateUnit(ctx, id, input))

export const archiveUnitAsAdmin = (actor: PlatformAdminActor, businessId: string, id: string): Promise<void> =>
  comoAdmin(actor, businessId, (ctx) => archiveUnit(ctx, id))

export const reorderUnitsAsAdmin = (actor: PlatformAdminActor, businessId: string, ids: string[]): Promise<void> => comoAdmin(actor, businessId, (ctx) => reorderUnits(ctx, ids))

export const restoreUnitAsAdmin = (actor: PlatformAdminActor, businessId: string, id: string): Promise<UnitView> => comoAdmin(actor, businessId, (ctx) => restoreUnit(ctx, id))

export const lookupUnitPostalCodeAsAdmin = (actor: PlatformAdminActor, businessId: string, cep: string): Promise<UnitPostalCode> =>
  comoAdmin(actor, businessId, (ctx) => lookupUnitPostalCode(ctx, cep))
