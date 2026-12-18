import type { TenantContext } from '@/server/auth/actor'
import type { TenantTx } from '@/server/db/tenant'

/*
 * Fila do Google Agenda, do lado do domínio: cada mudança de agendamento sobe a `generation` da linha dele em
 * `calendar_syncs`, na mesma transação da mudança. Nada aqui chama o Google nem lê ligação: o agendador (em
 * `src/server/calendar/worker.ts`) é quem lê o estado atual e deixa a agenda igual a ele. Nenhuma trava nova: o
 * enfileiramento roda sob as travas da operação que o chama.
 */

/** Marca o agendamento como "mudou": cria a linha ou sobe a geração e zera tentativas, espera e falha. */
export async function enqueueCalendarSync(tx: TenantTx, ctx: TenantContext, appointmentId: string): Promise<void> {
  await tx.calendarSync.upsert({
    where: { appointmentId },
    create: { businessId: ctx.businessId, appointmentId },
    update: {
      generation: { increment: 1 },
      attempts: 0,
      nextAttemptAt: null,
      failedAt: null,
      lastError: null,
    },
  })
}

export type CalendarScope = { professionalId: string } | { customerId: string } | { petId: string } | { unitId: string }

function scopeWhere(scope: CalendarScope): CalendarScope {
  if ('professionalId' in scope) return { professionalId: scope.professionalId }
  if ('customerId' in scope) return { customerId: scope.customerId }
  if ('petId' in scope) return { petId: scope.petId }
  return { unitId: scope.unitId }
}

/**
 * Enfileira os agendamentos de um profissional, de um cliente, de um pet ou de uma unidade, em ordem de id (a ordem fixa evita espera em
 * círculo entre duas operações). `futureOnly`: só os que ainda não terminaram. `onlyPlaced`: só os que já estão numa agenda.
 * Devolve quantos enfileirou.
 */
export async function enqueueCalendarFor(
  tx: TenantTx,
  ctx: TenantContext,
  scope: CalendarScope,
  o: { futureOnly: boolean; onlyPlaced?: boolean },
): Promise<number> {
  const where = scopeWhere(scope)
  const rows = await tx.appointment.findMany({
    where: {
      ...where,
      ...(o.futureOnly ? { endsAt: { gte: ctx.clock() } } : {}),
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  let ids = rows.map((r) => r.id)
  if (o.onlyPlaced === true && ids.length > 0) {
    const colocados = await tx.calendarSync.findMany({
      where: { appointmentId: { in: ids }, placedUserId: { not: null } },
      select: { appointmentId: true },
    })
    const set = new Set(colocados.map((c) => c.appointmentId))
    ids = ids.filter((id) => set.has(id))
  }
  for (const id of ids) await enqueueCalendarSync(tx, ctx, id)
  return ids.length
}
