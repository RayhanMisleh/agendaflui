import 'server-only'
import type { Actor } from '@/server/auth/actor'
import { assertPlatformAdmin, requireActiveAdmin } from '@/server/auth/platform-actor'
import { prisma } from '@/server/db/client'
import type { BillingPlan, Prisma } from '@/server/db/generated/client'
import { auditPlatform } from '@/server/domain/audit'
import { DomainError, isUniqueViolation, parse, z } from '@/server/domain/errors'

/*
 * Planos de cobrança (painel dev, Cobrança > Planos): valor, ciclo, forma e fidelidade que a ativação copia para a cobrança da
 * loja. Editar um plano nunca muda cobrança já criada (a cópia fica na assinatura). Plano em uso (conta anexada ou cobrança
 * ligada) não se apaga: desative. Toda gravação relê o admin, confere a versão e audita só nomes de campo.
 */

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>
type Tx = Prisma.TransactionClient

export type PlanView = {
  id: string
  name: string
  description: string | null
  valueCents: number
  cycle: BillingPlan['cycle']
  method: BillingPlan['method']
  commitmentMonths: number
  active: boolean
  displayOrder: number
  version: number
  /** Quantas contas têm o plano anexado. */
  accounts: number
}

const MSG_CONFLITO = 'Outra pessoa alterou este plano enquanto você editava. Recarregue a página e refaça a alteração.'
const MSG_EM_USO = 'Este plano está em uso por contas ou cobranças. Desative-o em vez de apagar.'
const MSG_NOME = 'Já existe um plano com este nome.'

const nameSchema = z.string('Informe o nome.').trim().min(1, 'Informe o nome.').max(60, 'O nome passa de 60 caracteres.')
const descriptionSchema = z
  .string()
  .trim()
  .max(200, 'A descrição passa de 200 caracteres.')
  .nullish()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v))
const planSchema = z.strictObject({
  name: nameSchema,
  description: descriptionSchema,
  valueCents: z.number('Informe o valor.').int('Informe o valor.').min(1, 'O valor precisa ser maior que zero.').max(100_000_000, 'Valor alto demais.'),
  cycle: z.enum(['MONTHLY', 'YEARLY'], 'Escolha o ciclo.'),
  method: z.enum(['PIX', 'BOLETO', 'PIX_BOLETO', 'CREDIT_CARD', 'PIX_CARD'], 'Escolha a forma de pagamento.'),
  commitmentMonths: z.number('Informe os meses.').int('Informe os meses.').min(0, 'Informe de 0 a 36 meses.').max(36, 'Informe de 0 a 36 meses.'),
})
const versionSchema = z.number('Versão inválida.').int('Versão inválida.').min(1, 'Versão inválida.')
const idSchema = z.uuid('Plano não encontrado.')

export type PlanInput = z.infer<typeof planSchema>

const conflito = (): DomainError => new DomainError('conflict', MSG_CONFLITO, { reason: 'stale_version' })
const naoAchado = (): DomainError => new DomainError('not_found', 'Plano não encontrado.')
const nomeRepetido = (): DomainError => new DomainError('validation', 'Confira os campos informados e tente de novo.', { fields: { name: MSG_NOME } })

function view(p: BillingPlan, accounts: number): PlanView {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    valueCents: p.valueCents,
    cycle: p.cycle,
    method: p.method,
    commitmentMonths: p.commitmentMonths,
    active: p.active,
    displayOrder: p.displayOrder,
    version: p.version,
    accounts,
  }
}

/** Os planos em ordem de exibição, com quantas contas usam cada um. `activeOnly`: só os que podem ser escolhidos. */
export async function listPlans(actor: PlatformAdminActor, opts: { activeOnly?: boolean } = {}): Promise<PlanView[]> {
  assertPlatformAdmin(actor)
  const rows = await prisma.billingPlan.findMany({
    where: opts.activeOnly === true ? { active: true } : {},
    orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { businesses: true } } },
  })
  return rows.map((p) => view(p, p._count.businesses))
}

/** Grava sob admin ativo relido; `mudar` devolve a linha final e a ação auditada. */
async function gravar<T>(actor: PlatformAdminActor, run: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await prisma.$transaction(async (tx) => {
      await requireActiveAdmin(tx, actor)
      return run(tx)
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw nomeRepetido()
    throw err
  }
}

export async function createPlan(actor: PlatformAdminActor, input: PlanInput): Promise<PlanView> {
  assertPlatformAdmin(actor)
  const i = parse(planSchema, input)
  return gravar(actor, async (tx) => {
    const last = await tx.billingPlan.aggregate({ _max: { displayOrder: true } })
    const plan = await tx.billingPlan.create({ data: { ...i, displayOrder: (last._max.displayOrder ?? 0) + 1 } })
    await auditPlatform(tx, actor, { businessId: null, action: 'billing.plan_created', targetType: 'billing_plan', targetId: plan.id, metadata: { fields: Object.keys(i) } })
    return view(plan, 0)
  })
}

export async function updatePlan(actor: PlatformAdminActor, planId: string, input: PlanInput, version: number): Promise<PlanView> {
  assertPlatformAdmin(actor)
  const id = parse(idSchema, planId)
  const i = parse(planSchema, input)
  const v = parse(versionSchema, version)
  return gravar(actor, async (tx) => {
    const r = await tx.billingPlan.updateMany({ where: { id, version: v }, data: { ...i, version: { increment: 1 } } })
    if (r.count === 0) throw (await tx.billingPlan.count({ where: { id } })) === 0 ? naoAchado() : conflito()
    const plan = await tx.billingPlan.findUniqueOrThrow({ where: { id } })
    await auditPlatform(tx, actor, { businessId: null, action: 'billing.plan_updated', targetType: 'billing_plan', targetId: id, metadata: { fields: Object.keys(i) } })
    return view(plan, await tx.business.count({ where: { billingPlanId: id } }))
  })
}

export async function setPlanActive(actor: PlatformAdminActor, planId: string, active: boolean, version: number): Promise<PlanView> {
  assertPlatformAdmin(actor)
  const id = parse(idSchema, planId)
  const v = parse(versionSchema, version)
  return gravar(actor, async (tx) => {
    const r = await tx.billingPlan.updateMany({ where: { id, version: v }, data: { active, version: { increment: 1 } } })
    if (r.count === 0) throw (await tx.billingPlan.count({ where: { id } })) === 0 ? naoAchado() : conflito()
    const plan = await tx.billingPlan.findUniqueOrThrow({ where: { id } })
    await auditPlatform(tx, actor, { businessId: null, action: active ? 'billing.plan_activated' : 'billing.plan_deactivated', targetType: 'billing_plan', targetId: id })
    return view(plan, await tx.business.count({ where: { billingPlanId: id } }))
  })
}

/** Só apaga plano sem conta anexada e sem cobrança ligada; senão `plan_in_use` (a tela manda desativar). */
export async function deletePlan(actor: PlatformAdminActor, planId: string): Promise<void> {
  assertPlatformAdmin(actor)
  const id = parse(idSchema, planId)
  await gravar(actor, async (tx) => {
    if ((await tx.billingPlan.count({ where: { id } })) === 0) throw naoAchado()
    const [accounts, subscriptions] = await Promise.all([tx.business.count({ where: { billingPlanId: id } }), tx.billingSubscription.count({ where: { planId: id } })])
    if (accounts + subscriptions > 0) throw new DomainError('conflict', MSG_EM_USO, { reason: 'plan_in_use' })
    await tx.billingPlan.delete({ where: { id } })
    await auditPlatform(tx, actor, { businessId: null, action: 'billing.plan_deleted', targetType: 'billing_plan', targetId: id })
  })
}

/** Anexa (ou, com `null`, solta) o plano da conta. Só plano ativo pode ser anexado; a versão é a da conta. */
export async function attachPlan(actor: PlatformAdminActor, businessId: string, planId: string | null, businessVersion: number): Promise<void> {
  assertPlatformAdmin(actor)
  const bid = z.uuid().safeParse(businessId)
  if (!bid.success) throw new DomainError('not_found', 'Conta não encontrada.')
  const pid = planId === null ? null : parse(idSchema, planId)
  const v = parse(versionSchema, businessVersion)
  await gravar(actor, async (tx) => {
    if (pid !== null) {
      const plan = await tx.billingPlan.findUnique({ where: { id: pid }, select: { active: true } })
      if (plan === null) throw naoAchado()
      const current = await tx.business.findUnique({ where: { id: bid.data }, select: { billingPlanId: true } })
      if (!plan.active && current?.billingPlanId !== pid) {
        throw new DomainError('validation', 'Confira os campos informados e tente de novo.', { fields: { planId: 'Este plano está desativado.' } })
      }
    }
    const r = await tx.business.updateMany({ where: { id: bid.data, version: v }, data: { billingPlanId: pid, version: { increment: 1 } } })
    if (r.count === 0) {
      throw (await tx.business.count({ where: { id: bid.data } })) === 0 ? new DomainError('not_found', 'Conta não encontrada.') : new DomainError('conflict', 'Outra pessoa alterou esta conta enquanto você editava. Recarregue a página e refaça a alteração.', { reason: 'stale_version' })
    }
    await auditPlatform(tx, actor, { businessId: bid.data, action: pid === null ? 'billing.plan_detached' : 'billing.plan_attached', targetType: 'business', targetId: bid.data, metadata: pid === null ? {} : { planId: pid } })
  })
}
