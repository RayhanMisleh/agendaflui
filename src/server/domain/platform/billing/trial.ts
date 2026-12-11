import 'server-only'
import type { Actor } from '@/server/auth/actor'
import { assertPlatformAdmin, requireActiveAdmin } from '@/server/auth/platform-actor'
import { prisma } from '@/server/db/client'
import type { Prisma } from '@/server/db/generated/client'
import { lockKeyRaw } from '@/server/db/tenant'
import { auditPlatform } from '@/server/domain/audit'
import { DomainError, parse, z } from '@/server/domain/errors'
import { addDays, dbDateToLocal, localToDbDate, todayIn } from '@/server/time'
import { TRIAL_PERIODS, trialEndFor, trialProblem, trialView, type TrialView } from './trial-dates'

/*
 * Teste grátis da conta (`businesses.trial_ends_on`). O fim do teste não bloqueia a loja nem cobra ninguém: só diz ao admin
 * quando gerar o link e impede vencimento antes dele. Com cobrança aberta o teste não muda (o primeiro vencimento já saiu dele).
 */

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

const TZ = 'America/Sao_Paulo'
const WATCH_DAYS = 7
const WATCH_LIMIT = 50
const OPEN_SUBSCRIPTIONS = ['CREATING', 'ACTIVE', 'CANCEL_FAILED'] as const

/** O teste pedido na criação da conta. `lastFreeDay` só vale com `date`. */
export const newTrialSchema = z.object({
  period: z.enum(['none', ...TRIAL_PERIODS], 'Escolha uma das opções de teste.'),
  lastFreeDay: z.string().optional(),
})
export type NewTrial = z.infer<typeof newTrialSchema>

/** `none` tira o teste da conta; `end` encerra hoje (a cobrança já pode começar). */
const changeSchema = z.strictObject({
  period: z.enum(['none', 'end', ...TRIAL_PERIODS], 'Escolha uma das opções de teste.'),
  lastFreeDay: z.string().optional(),
})
export type TrialChange = z.infer<typeof changeSchema>

const versionSchema = z.number('Versão inválida.').int('Versão inválida.').min(1, 'Versão inválida.')

/** O dia em que a cobrança de uma conta nova começa, ou o motivo de o período não valer. */
export function newTrialEnd(trial: NewTrial | undefined, now: Date): { endsOn: string | null; problem: string | null } {
  if (trial === undefined || trial.period === 'none') return { endsOn: null, problem: null }
  const today = todayIn(TZ, now)
  const endsOn = trialEndFor(trial.period, trial.lastFreeDay ?? '', today)
  return { endsOn, problem: trialProblem(endsOn, today) }
}

/**
 * Dá, estende, muda, encerra ou tira o teste. Os tamanhos prontos somam ao fim do teste que está valendo (estender) ou contam de
 * hoje. Confere a versão da conta e relê o admin; a trava `billing` impede mudar no meio de uma ativação.
 */
export async function changeTrial(actor: PlatformAdminActor, businessId: string, input: TrialChange, businessVersion: number, now: Date): Promise<{ trialEndsOn: string | null }> {
  assertPlatformAdmin(actor)
  const bid = z.uuid().safeParse(businessId)
  if (!bid.success) throw new DomainError('not_found', 'Conta não encontrada.')
  const id = bid.data
  const i = parse(changeSchema, input)
  const v = parse(versionSchema, businessVersion)
  const today = todayIn(TZ, now)
  return prisma.$transaction(async (tx) => {
    await requireActiveAdmin(tx, actor)
    await lockKeyRaw(tx, id, 'billing', id)
    const business = await tx.business.findUnique({ where: { id }, select: { status: true, version: true, trialEndsOn: true } })
    if (business === null) throw new DomainError('not_found', 'Conta não encontrada.')
    const stale = (): DomainError => new DomainError('conflict', 'Outra pessoa alterou esta conta enquanto você editava. Recarregue a página e refaça a alteração.', { reason: 'stale_version' })
    if (business.version !== v) throw stale()
    if (business.status === 'ARCHIVED') throw new DomainError('conflict', 'Conta arquivada não tem teste grátis. Reative a conta primeiro.', { reason: 'billing_invalid_state' })
    if ((await tx.billingSubscription.count({ where: { businessId: id, status: { in: [...OPEN_SUBSCRIPTIONS] } } })) > 0) {
      throw new DomainError('conflict', 'Esta conta já tem cobrança. Para mudar o teste, cancele a cobrança e gere outra depois.', { reason: 'billing_already_active' })
    }
    const current = business.trialEndsOn === null ? null : trialView(dbDateToLocal(business.trialEndsOn), today)
    let endsOn: string | null
    if (i.period === 'none') endsOn = null
    else if (i.period === 'end') {
      if (current?.state !== 'active') throw new DomainError('conflict', 'Esta conta não está em teste.', { reason: 'billing_invalid_state' })
      endsOn = today
    } else {
      endsOn = trialEndFor(i.period, i.lastFreeDay ?? '', current?.state === 'active' ? current.endsOn : today)
      const problem = trialProblem(endsOn, today)
      if (problem !== null) throw new DomainError('validation', problem, { fields: { [i.period === 'date' ? 'lastFreeDay' : 'period']: problem } })
    }
    const r = await tx.business.updateMany({ where: { id, version: v }, data: { trialEndsOn: endsOn === null ? null : localToDbDate(endsOn), version: { increment: 1 } } })
    if (r.count === 0) throw stale()
    await auditPlatform(tx, actor, {
      businessId: id,
      action: i.period === 'none' ? 'billing.trial_removed' : i.period === 'end' ? 'billing.trial_ended' : 'billing.trial_set',
      targetType: 'business',
      targetId: id,
      metadata: endsOn === null ? {} : { trialEndsOn: endsOn },
    })
    return { trialEndsOn: endsOn }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Leitura

/** O que as consultas precisam ler da conta para saber do teste. */
export const TRIAL_SELECT = {
  status: true,
  trialEndsOn: true,
  billingSubscriptions: { select: { status: true, canceledAt: true } },
} satisfies Prisma.BusinessSelect

type TrialSource = Prisma.BusinessGetPayload<{ select: typeof TRIAL_SELECT }>

/**
 * O teste que ainda interessa: o que está valendo, ou o que acabou sem que a cobrança tenha começado. Com cobrança aberta, ou
 * cancelada só depois do fim do teste, o teste já cumpriu o papel dele (`null`), como em conta arquivada ou sem teste.
 */
export function currentTrial(b: TrialSource, today: string): TrialView | null {
  if (b.trialEndsOn === null || b.status === 'ARCHIVED') return null
  const trial = trialView(dbDateToLocal(b.trialEndsOn), today)
  if (trial.state === 'active') return trial
  const billed = b.billingSubscriptions.some((s) => s.status !== 'CANCELED' || (s.canceledAt !== null && todayIn(TZ, s.canceledAt) >= trial.endsOn))
  return billed ? null : trial
}

export type TrialRow = TrialView & {
  businessId: string
  businessName: string
  owner: { name: string; email: string; phone: string | null } | null
  /** O link de cobrança já foi gerado. */
  billed: boolean
}

/**
 * Com quem falar: primeiro os testes que acabam nos próximos 7 dias (o mais perto do fim antes), depois os que acabaram sem cobrança
 * (o mais recente antes). Vem até `WATCH_LIMIT` linhas; `total` é quantos existem.
 */
export async function trialsToWatch(actor: PlatformAdminActor, now: Date): Promise<{ rows: TrialRow[]; total: number }> {
  assertPlatformAdmin(actor)
  const today = todayIn(TZ, now)
  const found = await prisma.business.findMany({
    where: { status: { not: 'ARCHIVED' }, trialEndsOn: { not: null, lte: localToDbDate(addDays(today, WATCH_DAYS)) } },
    orderBy: [{ trialEndsOn: 'asc' }, { name: 'asc' }],
    select: {
      id: true,
      name: true,
      ...TRIAL_SELECT,
      memberships: { where: { role: 'OWNER', active: true }, orderBy: { createdAt: 'asc' }, take: 1, select: { user: { select: { name: true, email: true, phone: true } } } },
    },
  })
  const all = found.flatMap((b): TrialRow[] => {
    const trial = currentTrial(b, today)
    if (trial === null) return []
    return [{ ...trial, businessId: b.id, businessName: b.name, owner: b.memberships[0]?.user ?? null, billed: b.billingSubscriptions.some((s) => s.status !== 'CANCELED') }]
  })
  const rows = [...all.filter((t) => t.state === 'active'), ...all.filter((t) => t.state === 'ended').reverse()]
  return { rows: rows.slice(0, WATCH_LIMIT), total: rows.length }
}
