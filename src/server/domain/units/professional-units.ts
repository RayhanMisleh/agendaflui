import type { TenantContext } from '@/server/auth/actor'
import { audit } from '@/server/domain/audit'
import { authorize, DomainError, orNotFound, parse, z } from '@/server/domain/errors'

const idsSchema = z.array(z.uuid('Escolha unidades válidas.')).max(30, 'Há unidades demais na lista.')

/**
 * Onde o profissional atende. Lista vazia = todas as unidades (e é o caso de toda conta de uma unidade). Só unidades da conta
 * e não arquivadas. Substitui as ligações; repetir a mesma lista não audita.
 */
export async function setProfessionalUnits(ctx: TenantContext, professionalId: string, unitIds: string[]): Promise<void> {
  authorize(ctx, 'manage_team')
  const wanted = [...new Set(parse(idsSchema, unitIds))]
  if (!z.uuid().safeParse(professionalId).success) throw new DomainError('not_found', 'Profissional não encontrado.')
  await ctx.db.$transaction(async (tx) => {
    await tx.$lockKey('professional', professionalId)
    const pro = orNotFound(
      await tx.professional.findUnique({
        where: { id: professionalId },
        select: { archivedAt: true },
      }),
      'Profissional',
    )
    if (pro.archivedAt !== null) throw new DomainError('conflict', 'Este profissional está arquivado. Não é possível alterá-lo.')
    if (
      wanted.length > 0 &&
      (await tx.unit.count({
        where: { id: { in: wanted }, archivedAt: null },
      })) !== wanted.length
    ) {
      throw new DomainError('validation', 'Alguma unidade escolhida não existe ou está arquivada. Escolha de novo.', {
        fields: { unitIds: 'Escolha apenas unidades da conta.' },
      })
    }
    const current = (
      await tx.professionalUnit.findMany({
        where: { professionalId },
        select: { unitId: true },
      })
    ).map((l) => l.unitId)
    if (current.length === wanted.length && current.every((id) => wanted.includes(id))) return
    await tx.professionalUnit.deleteMany({ where: { professionalId } })
    if (wanted.length > 0) {
      await tx.professionalUnit.createMany({
        data: wanted.map((unitId) => ({
          businessId: ctx.businessId,
          professionalId,
          unitId,
        })),
      })
    }
    await audit(
      ctx,
      {
        action: 'professional.units_set',
        targetType: 'Professional',
        targetId: professionalId,
        metadata: { count: wanted.length },
      },
      tx,
    )
  })
}

/**
 * "Todas marcadas" vale "atende em todas, inclusive as futuras" (lista vazia). Quem decide é o servidor, pelas unidades ativas de
 * agora, e não um total enviado pelo navegador (uma tela velha poderia estar sem uma unidade nova).
 */
export async function collapseToAllUnits(ctx: TenantContext, unitIds: string[]): Promise<string[]> {
  const active = await ctx.db.unit.findMany({
    where: { active: true, archivedAt: null },
    select: { id: true },
  })
  const marked = new Set(unitIds)
  return active.length > 0 && active.every((u) => marked.has(u.id)) ? [] : unitIds
}
