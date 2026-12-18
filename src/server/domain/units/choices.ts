import type { TenantContext } from '@/server/auth/actor'
import { parse, z } from '@/server/domain/errors'
import { listCandidates } from '@/server/domain/scheduling/availability'
import { listUnits, multiUnit, type UnitView } from '@/server/domain/units/units'

const serviceIdsSchema = z.array(z.uuid('Escolha serviços válidos.')).min(1, 'Escolha pelo menos um serviço.').max(10)

/**
 * O passo "Qual unidade?" do cliente. `required` é falso em conta de uma unidade só (nenhum passo). Com várias, `units` traz só as
 * ativas que têm ao menos um profissional que faz todos os serviços escolhidos (na ordem de exibição); com uma só, a tela
 * escolhe sozinha e pula; sem nenhuma, nenhuma unidade atende esses serviços.
 */
export async function getUnitChoices(ctx: TenantContext, serviceIds: string[]): Promise<{ required: boolean; units: UnitView[] }> {
  if (!(await multiUnit(ctx))) return { required: false, units: [] }
  const ids = parse(serviceIdsSchema, serviceIds)
  const candidates = (await listCandidates(ctx, ids)).map((c) => c.id)
  const links = await ctx.db.professionalUnit.findMany({ where: { professionalId: { in: candidates } }, select: { professionalId: true, unitId: true } })
  const linked = new Set(links.map((l) => l.professionalId))
  // Quem não tem unidade ligada atende em todas.
  const everywhere = candidates.some((id) => !linked.has(id))
  const served = new Set(links.map((l) => l.unitId))
  const units = (await listUnits(ctx)).filter((u) => everywhere || served.has(u.id))
  return { required: true, units }
}
