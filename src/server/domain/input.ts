import type { TenantContext } from '@/server/auth/actor'
import { DomainError } from '@/server/domain/errors'

/** Remove as chaves `undefined` (campo não enviado), mantendo o tipo `Partial<T>` até o Prisma. */
export function definedOnly<T extends Record<string, unknown>>(data: T): Partial<T> {
  const result: Partial<T> = {}
  for (const key in data) {
    if (data[key] !== undefined) result[key] = data[key]
  }
  return result
}

/** O cliente do app (com ou sem login) tem visão reduzida: só o que está ativo e não arquivado, sem campos internos. */
export function isCustomer(ctx: TenantContext): boolean {
  return ctx.actor.kind === 'customer' || ctx.actor.kind === 'guest'
}

/** Quem sobe um arquivo: a equipe (ou o admin da plataforma que entrou na conta). O cliente do app não sobe arquivo. */
export function fileAuthor(ctx: TenantContext): { type: 'USER' | 'PLATFORM_ADMIN'; id: string | null } {
  const actor = ctx.actor
  if (actor.kind === 'member') return { type: 'USER', id: actor.userId }
  if (actor.kind === 'impersonator' || actor.kind === 'platform_admin') return { type: 'PLATFORM_ADMIN', id: actor.adminId }
  throw new DomainError('forbidden', 'Você não tem permissão para fazer isso.')
}
