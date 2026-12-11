import 'server-only'
import { randomBytes } from 'node:crypto'
import type { Actor } from '@/server/auth/actor'
import { assertPlatformAdmin, requireActiveAdmin } from '@/server/auth/platform-actor'
import { prisma } from '@/server/db/client'
import type { BillingPlan, BillingSubscription, Business, Prisma } from '@/server/db/generated/client'
import { lockKeyRaw } from '@/server/db/tenant'
import { auditPlatform } from '@/server/domain/audit'
import { DomainError, isUniqueViolation, parse, z } from '@/server/domain/errors'
import { integrations, IntegrationError, type AsaasCreds, type AsaasSubscription } from '@/server/integrations'
import { adjustDueDate, dbDateToLocal, dueDateAdjustedNotice, isLocalDate, localToDbDate, todayIn } from '@/server/time'
import { readAsaasCreds } from '../asaas-secrets'
import { documentoValido, normalizarDocumento, updateBusinessData } from '../businesses'
import { credsOrThrow } from './creds'
import { processEvent, recordSyntheticEvent } from './events'
import { asaasBillingType } from './methods'
import { parsePixExpiry } from './pix-expiry'
import { applyPayment } from './sync'
import { OPEN_STATUSES } from './status'

/*
 * Mensalidade de uma loja no Asaas: ativar (a partir de um plano), alterar o valor e cancelar. Cada chamada ao Asaas fica fora de
 * transação; a trava `billing` da loja só cobre as gravações locais. O `POST /subscriptions` nunca é repetido: a reserva
 * `CREATING` (com o id que vira `externalReference`) é o que impede duas ativações juntas e o que permite reencontrar a
 * assinatura quando a resposta se perde. Os meses entram pelo caminho único de `sync.ts`.
 */

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>
type Tx = Prisma.TransactionClient

const PLATFORM_TIME_ZONE = 'America/Sao_Paulo'
const MAX_VALUE_CENTS = 100_000_000

/** `valueCents` é o valor combinado só desta loja; sem ele vale o do plano. Ciclo, forma e fidelidade vêm sempre do plano. */
export type ActivateInput = { planId: string; planVersion: number; valueCents?: number | null; firstDueDate: string; document?: string | null; businessVersion: number }

const MSG_NAO_CONECTADO = 'O Asaas não está conectado.'
const MSG_VALIDACAO = 'Confira os campos informados e tente de novo.'
const MSG_GATEWAY = 'Não foi possível falar com o Asaas agora. Tente de novo em instantes.'
const MSG_JA_ATIVA = 'Esta conta já tem uma mensalidade ativa ou sendo criada.'
const MSG_DOCUMENTO = 'Informe um CPF ou CNPJ válido.'
const MSG_JA_ATIVA_PENDENTE = 'Esta conta tem uma mensalidade com cancelamento pendente no Asaas. Espere a rotina diária concluir o cancelamento.'
const MSG_DOCUMENTO_ALFA = 'O Asaas ainda não aceita CNPJ com letras. Troque o documento no formulário de dados do Resumo da conta (o campo desta tela é ignorado quando a conta já tem documento).'
const MSG_NAO_CONFIRMADO = 'O Asaas não confirmou a criação. Confira em alguns minutos: a rotina diária termina ou libera a ativação.'
const MSG_CONFLITO = 'Outra pessoa alterou esta mensalidade enquanto você editava. Recarregue a página e refaça a alteração.'

const valueSchema = z.number('Informe o valor.').int('Informe o valor.').min(1, 'O valor precisa ser maior que zero.').max(MAX_VALUE_CENTS, 'Valor alto demais.')
const versionSchema = z.number('Versão inválida.').int('Versão inválida.').min(1, 'Versão inválida.')
const dateSchema = z.string('Informe a data.').refine(isLocalDate, 'Informe uma data válida.')
const activateSchema = z.strictObject({
  planId: z.uuid('Escolha o plano.'),
  planVersion: versionSchema,
  valueCents: valueSchema.nullish(),
  firstDueDate: dateSchema,
  document: z.string().nullish(),
  businessVersion: versionSchema,
})
const changeValueSchema = z.strictObject({ valueCents: valueSchema, applyToOpen: z.boolean(), version: versionSchema })
const versionOnlySchema = z.strictObject({ version: versionSchema })

export const conflito = (): DomainError => new DomainError('conflict', MSG_CONFLITO, { reason: 'stale_version' })
export const invalidState = (message: string): DomainError => new DomainError('conflict', message, { reason: 'billing_invalid_state' })
export const gatewayError = (): DomainError => new DomainError('conflict', MSG_GATEWAY, { reason: 'billing_gateway' })
export const fieldError = (field: string, message: string): DomainError => new DomainError('validation', MSG_VALIDACAO, { fields: { [field]: message } })

const FORM_FIELD = { document: 'document', dueDate: 'firstDueDate', value: 'valueCents', email: 'email', phone: 'phone' } as const

/** Erro do Asaas para erro de domínio: recusa de um campo vira erro no campo; o resto, falha do Asaas (sem texto do provedor). */
function fromGateway(err: unknown): never {
  if (err instanceof IntegrationError) {
    if (err.code === 'rejected' && err.field !== undefined) throw fieldError(FORM_FIELD[err.field], err.message)
    throw gatewayError()
  }
  throw err
}

/** A resposta ao `POST` pode ter se perdido com a assinatura já criada no Asaas. */
function mayHaveBeenCreated(err: unknown): boolean {
  return err instanceof IntegrationError && (err.code === 'timeout' || err.code === 'unavailable' || err.code === 'invalid_response')
}

/** Celular no formato do Asaas: DDD + número, sem o 55. */
function mobileForAsaas(phone: string | null): string | null {
  if (phone === null) return null
  const d = phone.replace(/\D/g, '')
  if (d === '') return null
  return d.startsWith('55') && d.length >= 12 ? d.slice(2) : d
}

/** Dia do vencimento e o aviso de dia útil, para o formulário confirmar antes de ativar. */
export function previewActivation(firstDueDate: string): { dueDay: number; notice: string | null } {
  if (!isLocalDate(firstDueDate)) throw fieldError('firstDueDate', 'Informe uma data válida.')
  return { dueDay: Number(firstDueDate.slice(8, 10)), notice: dueDateAdjustedNotice(firstDueDate, adjustDueDate(firstDueDate).date) }
}

function checkDueDate(firstDueDate: string, now: Date): void {
  if (Number(firstDueDate.slice(8, 10)) > 28) throw fieldError('firstDueDate', 'Escolha um dia de 1 a 28.')
  if (firstDueDate < todayIn(PLATFORM_TIME_ZONE, now)) throw fieldError('firstDueDate', 'O vencimento não pode ser no passado.')
}

/** Durante o teste grátis nada vence: o vencimento é o dia em que a cobrança começa, ou depois. `field` é o campo do erro. */
export function checkTrial(trialEndsOn: Date | null, dueDate: string, field: 'firstDueDate' | 'dueDate' = 'firstDueDate'): void {
  if (trialEndsOn === null) return
  const start = dbDateToLocal(trialEndsOn)
  if (dueDate < start) throw fieldError(field, `A conta está em teste grátis. Escolha um vencimento a partir de ${start.split('-').reverse().join('/')}.`)
}

/** CPF/CNPJ numérico e válido; CNPJ alfanumérico tem motivo próprio (o Asaas ainda não o aceita). */
function checkedDocument(raw: string): string {
  const d = normalizarDocumento(raw)
  if (!documentoValido(d)) throw fieldError('document', MSG_DOCUMENTO)
  if (/[A-Z]/.test(d)) throw new DomainError('validation', MSG_VALIDACAO, { reason: 'billing_document', fields: { document: MSG_DOCUMENTO_ALFA } })
  return d
}

async function reserve(actor: PlatformAdminActor, business: Business, i: { plan: BillingPlan; planVersion: number; valueCents: number; firstDueDate: string }): Promise<BillingSubscription> {
  try {
    return await prisma.$transaction(async (tx) => {
      await requireActiveAdmin(tx, actor)
      await lockKeyRaw(tx, business.id, 'billing', business.id)
      // A linha das configurações é travada aqui e no "Desconectar": a reserva e a desconexão não passam juntas. Quem chega depois
      // vê o resultado da outra (desconectado: recusa; reserva `CREATING` gravada: o "Desconectar" recusa).
      const [conn] = await tx.$queryRaw<{ api_key_enc: string | null; webhook_status: string }[]>`select api_key_enc, webhook_status::text as webhook_status from billing_settings where id = 1 for update`
      if (conn === undefined || conn.api_key_enc === null || conn.webhook_status === 'DISCONNECTED') {
        throw new DomainError('conflict', MSG_NAO_CONECTADO, { reason: 'billing_not_connected' })
      }
      // O plano que a tela mostrou ainda é o mesmo: ciclo, forma e fidelidade vêm dele, e uma edição no meio mudaria a cobrança.
      if ((await tx.billingPlan.count({ where: { id: i.plan.id, version: i.planVersion, active: true } })) !== 1) throw conflito()
      const current = await tx.business.findUnique({ where: { id: business.id }, select: { status: true, trialEndsOn: true } })
      if (current?.status !== 'ACTIVE') throw invalidState('Só uma conta ativa pode ter mensalidade.')
      checkTrial(current.trialEndsOn, i.firstDueDate)
      const open = await tx.billingSubscription.findFirst({ where: { businessId: business.id, status: { in: ['CREATING', 'ACTIVE', 'CANCEL_FAILED'] } }, select: { status: true } })
      if (open !== null) throw new DomainError('conflict', open.status === 'CANCEL_FAILED' ? MSG_JA_ATIVA_PENDENTE : MSG_JA_ATIVA, { reason: 'billing_already_active' })
      const settings = await tx.billingSettings.findUnique({ where: { id: 1 }, select: { fineBp: true, interestMonthBp: true } })
      return tx.billingSubscription.create({
        data: {
          businessId: business.id,
          status: 'CREATING',
          valueCents: i.valueCents,
          firstDueDate: localToDbDate(i.firstDueDate),
          method: i.plan.method,
          planId: i.plan.id,
          planName: i.plan.name,
          cycle: i.plan.cycle,
          commitmentMonths: i.plan.commitmentMonths,
          fineBp: settings?.fineBp ?? 0,
          interestMonthBp: settings?.interestMonthBp ?? 0,
          createdById: actor.adminId,
        },
      })
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw new DomainError('conflict', MSG_JA_ATIVA, { reason: 'billing_already_active' })
    throw err
  }
}

export async function dropReservation(id: string): Promise<void> {
  try {
    await prisma.billingSubscription.deleteMany({ where: { id, status: 'CREATING' } })
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'billing_reservation_drop_failed', error: err instanceof Error ? err.name : 'unknown' }))
  }
}

/** O customer da loja no Asaas: o já gravado, senão o que o Asaas já tem para a loja, senão um novo. O vínculo é gravado na hora. */
async function ensureCustomer(creds: AsaasCreds, business: Business, document: string, notificationDisabled: boolean): Promise<string> {
  const known = await prisma.billingCustomer.findUnique({ where: { businessId: business.id }, select: { asaasCustomerId: true } })
  if (known !== null) return known.asaasCustomerId
  const asaas = integrations().asaas
  let id = (await asaas.findCustomerByReference(creds, business.id))?.id
  if (id === undefined) {
    const owner = await prisma.membership.findFirst({ where: { businessId: business.id, role: 'OWNER', active: true }, orderBy: { createdAt: 'asc' }, select: { user: { select: { email: true, phone: true } } } })
    const email = owner?.user.email ?? business.email
    const phone = owner?.user.phone ?? business.phone
    id = (await asaas.createCustomer(creds, { name: business.name, cpfCnpj: document, email, mobilePhone: mobileForAsaas(phone), externalReference: business.id, notificationDisabled })).id
  }
  try {
    await prisma.billingCustomer.create({ data: { businessId: business.id, environment: creds.environment, asaasCustomerId: id, document, publicToken: randomBytes(16).toString('hex') } })
  } catch (err) {
    if (!isUniqueViolation(err)) throw err
    // Outro caminho gravou o vínculo da loja no meio: vale o dele.
    return (await prisma.billingCustomer.findUniqueOrThrow({ where: { businessId: business.id }, select: { asaasCustomerId: true } })).asaasCustomerId
  }
  return id
}

/** O `POST /subscriptions` pode ter criado a assinatura e a busca não a confirmou: a reserva não pode ser apagada. */
class CreationUnconfirmed extends Error {}

/** `POST /subscriptions` uma vez só; sem resposta, procura a assinatura pelo `externalReference`. Sem achar (ou com a busca falhando), `CreationUnconfirmed`. */
async function createInAsaas(creds: AsaasCreds, reservation: BillingSubscription, customerId: string, business: Business): Promise<AsaasSubscription> {
  const asaas = integrations().asaas
  try {
    return await asaas.createSubscription(creds, {
      customerId,
      billingType: asaasBillingType(reservation.method),
      cycle: reservation.cycle,
      valueCents: reservation.valueCents,
      nextDueDate: dbDateToLocal(reservation.firstDueDate),
      description: `${reservation.cycle === 'YEARLY' ? 'Anuidade' : 'Mensalidade'} AgendaFlui — ${business.name}`,
      externalReference: reservation.id,
      fineBp: reservation.fineBp,
      interestMonthBp: reservation.interestMonthBp,
    })
  } catch (err) {
    if (!mayHaveBeenCreated(err)) throw err
    let found: AsaasSubscription | null
    try {
      found = await asaas.findSubscriptionByReference(creds, reservation.id)
    } catch {
      throw new CreationUnconfirmed()
    }
    if (found === null) throw new CreationUnconfirmed()
    return found
  }
}

/**
 * Apaga no Asaas os meses em aberto (`PENDING`/`OVERDUE`, ainda não excluídos) de uma assinatura, os que o próprio Asaas lista
 * mais os ids locais dados: não se sabe se o `DELETE` da assinatura leva os meses junto. Assinatura que o Asaas já não
 * encontra não tem o que listar. Falha do Asaas sobe como `IntegrationError`.
 */
export async function deleteOpenMonthsInAsaas(creds: AsaasCreds, asaasSubscriptionId: string, localPaymentIds: readonly string[] = []): Promise<void> {
  const asaas = integrations().asaas
  const ids = new Set(localPaymentIds)
  try {
    for (const p of await asaas.listSubscriptionPayments(creds, asaasSubscriptionId)) {
      if (!p.deleted && (p.status === 'PENDING' || p.status === 'OVERDUE')) ids.add(p.id)
    }
  } catch (err) {
    if (!(err instanceof IntegrationError) || err.code !== 'rejected') throw err
    console.warn(JSON.stringify({ level: 'warn', event: 'billing_open_months_list_rejected' }))
  }
  for (const id of ids) await asaas.deletePayment(creds, id)
}

/** Desfaz no Asaas uma assinatura que não foi gravada, com o primeiro mês que ela gerou; se o Asaas não confirmar, a linha fica `CANCEL_FAILED` para a conciliação. */
async function compensate(creds: AsaasCreds, reservationId: string, asaasSubscriptionId: string): Promise<void> {
  try {
    await integrations().asaas.deleteSubscription(creds, asaasSubscriptionId)
    await deleteOpenMonthsInAsaas(creds, asaasSubscriptionId)
    await dropReservation(reservationId)
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'billing_activation_compensation_failed', error: err instanceof Error ? err.name : 'unknown' }))
    await prisma.billingSubscription.updateMany({
      where: { id: reservationId, status: 'CREATING' },
      data: { status: 'CANCEL_FAILED', asaasSubscriptionId, version: { increment: 1 } },
    })
  }
}

/** Melhor esforço: PIX copia e cola e linha digitável dos meses recém-gravados. */
async function fillPaymentCodes(creds: AsaasCreds, subscriptionId: string, now: Date): Promise<void> {
  const rows = await prisma.billingPayment.findMany({ where: { subscriptionId, status: { in: [...OPEN_STATUSES] } }, select: { id: true, asaasPaymentId: true, billingType: true } })
  for (const row of rows) {
    try {
      const [pix, field] = await Promise.all([
        integrations().asaas.getPix(creds, row.asaasPaymentId),
        row.billingType === 'BOLETO' ? integrations().asaas.getIdentificationField(creds, row.asaasPaymentId) : Promise.resolve(null),
      ])
      await prisma.billingPayment.update({
        where: { id: row.id },
        data: { pixPayload: pix?.payload ?? null, pixExpiresAt: pix === null ? null : parsePixExpiry(pix.expiresAt, now), identificationField: field },
      })
    } catch (err) {
      console.warn(JSON.stringify({ level: 'warn', event: 'billing_payment_codes_failed', error: err instanceof Error ? err.name : 'unknown' }))
    }
  }
}

/** Passa a reserva `CREATING` para `ACTIVE` com o id do Asaas (sob a trava `billing` de quem chama). `false`: a reserva já não está `CREATING`. */
async function markReservationActive(tx: Tx, reservationId: string, asaasSubscriptionId: string): Promise<boolean> {
  const r = await tx.billingSubscription.updateMany({
    where: { id: reservationId, status: 'CREATING' },
    data: { status: 'ACTIVE', asaasSubscriptionId, version: { increment: 1 } },
  })
  return r.count === 1
}

/**
 * Rotina diária: a reserva `CREATING` de uma loja arquivada cujo `DELETE` no Asaas falhou vira `CANCEL_FAILED` com o id achado, e
 * `retryFailedCancellations` termina o cancelamento. `false`: a reserva já foi resolvida por outro caminho.
 */
export async function failReservationCancel(sub: BillingSubscription, asaasSubscriptionId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await lockKeyRaw(tx, sub.businessId, 'billing', sub.businessId)
    const r = await tx.billingSubscription.updateMany({
      where: { id: sub.id, status: 'CREATING' },
      data: { status: 'CANCEL_FAILED', asaasSubscriptionId, version: { increment: 1 } },
    })
    if (r.count !== 1) return false
    await auditCancel(tx, { actor: null }, sub, 'billing.subscription_cancel_failed')
    return true
  })
}

/** Leva os meses da assinatura pelo caminho único de `sync.ts` (com o ajuste de dia útil) e preenche PIX e linha digitável. */
export async function importSubscriptionMonths(creds: AsaasCreds, subscriptionId: string, asaasSubscriptionId: string, now: Date): Promise<void> {
  for (const p of await integrations().asaas.listSubscriptionPayments(creds, asaasSubscriptionId)) {
    await applyPayment(p.id, { creds, eventType: 'ACTIVATION' })
  }
  await fillPaymentCodes(creds, subscriptionId, now)
}

/**
 * Rotina diária: a reserva `CREATING` cujo POST o Asaas executou (a resposta se perdeu) vira `ACTIVE` com o id achado pelo
 * `externalReference`, auditada como ação do sistema. `false`: a reserva já foi resolvida por outro caminho.
 */
export async function recoverReservation(sub: BillingSubscription, asaasSubscriptionId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await lockKeyRaw(tx, sub.businessId, 'billing', sub.businessId)
    if (!(await markReservationActive(tx, sub.id, asaasSubscriptionId))) return false
    await tx.auditLog.create({
      data: {
        businessId: sub.businessId,
        action: 'billing.subscription_created',
        targetType: 'billing_subscription',
        targetId: sub.id,
        actorType: 'SYSTEM',
        actorId: null,
        actorName: 'Sistema',
        onBehalf: false,
        metadata: { valueCents: sub.valueCents, method: sub.method, recovered: true },
      },
    })
    return true
  })
}

/**
 * Customer e `POST /subscriptions`. A reserva só é apagada quando sabemos que nada foi criado (falha antes do POST, recusa ou
 * revogação). Resultado incerto do POST: a linha `CREATING` fica, e a rotina diária a resolve pelo `externalReference`.
 */
async function createWithCustomer(creds: AsaasCreds, reservation: BillingSubscription, business: Business, document: string): Promise<AsaasSubscription> {
  try {
    const settings = await prisma.billingSettings.findUnique({ where: { id: 1 }, select: { asaasNotifies: true } })
    const customerId = await ensureCustomer(creds, business, document, !(settings?.asaasNotifies ?? false))
    return await createInAsaas(creds, reservation, customerId, business)
  } catch (err) {
    if (err instanceof CreationUnconfirmed) throw new DomainError('conflict', MSG_NAO_CONFIRMADO, { reason: 'billing_gateway' })
    await dropReservation(reservation.id)
    return fromGateway(err)
  }
}

/**
 * Ativa a mensalidade (spec 6.5): valida, confere o plano, grava o documento se faltar, reserva, garante o customer (gravado antes do POST, para
 * o webhook do primeiro mês achar a loja), cria a assinatura no Asaas, ativa a linha local e leva os meses pelo caminho de `sync.ts`.
 */
export async function activateSubscription(
  actor: PlatformAdminActor,
  businessId: string,
  input: ActivateInput,
  now: Date,
): Promise<{ subscriptionId: string; dueDateNotice: string | null }> {
  assertPlatformAdmin(actor)
  const i = parse(activateSchema, input)
  checkDueDate(i.firstDueDate, now)
  await requireActiveAdmin(prisma, actor)
  const creds = await credsOrThrow()
  const plan = await prisma.billingPlan.findUnique({ where: { id: i.planId } })
  if (plan === null || !plan.active) throw fieldError('planId', 'Escolha um plano ativo.')
  if (plan.version !== i.planVersion) throw conflito()
  const valueCents = i.valueCents ?? plan.valueCents
  const idOk = z.uuid().safeParse(businessId).success
  const found = idOk ? await prisma.business.findUnique({ where: { id: businessId } }) : null
  if (found === null) throw new DomainError('not_found', 'Conta não encontrada.')
  if (found.status !== 'ACTIVE') throw invalidState('Só uma conta ativa pode ter mensalidade.')
  checkTrial(found.trialEndsOn, i.firstDueDate)

  let document: string
  let business = found
  if (found.document !== null) {
    document = checkedDocument(found.document)
  } else {
    if (i.document === undefined || i.document === null || i.document.trim() === '') throw fieldError('document', 'Informe o CPF ou CNPJ da conta.')
    document = checkedDocument(i.document)
    await updateBusinessData(actor, businessId, i.businessVersion, { document })
    business = { ...found, document }
  }

  const reservation = await reserve(actor, business, { plan, planVersion: i.planVersion, valueCents, firstDueDate: i.firstDueDate })
  const remote = await createWithCustomer(creds, reservation, business, document)

  try {
    await prisma.$transaction(async (tx) => {
      await requireActiveAdmin(tx, actor)
      await lockKeyRaw(tx, businessId, 'billing', businessId)
      if (!(await markReservationActive(tx, reservation.id, remote.id))) throw new Error('billing_reservation_lost')
      // O plano passa a ser o da conta; a versão da conta não anda (não é edição de dados).
      await tx.business.update({ where: { id: businessId }, data: { billingPlanId: plan.id } })
      await auditPlatform(tx, actor, {
        businessId,
        action: 'billing.subscription_created',
        targetType: 'billing_subscription',
        targetId: reservation.id,
        metadata: { planId: plan.id, valueCents, firstDueDate: i.firstDueDate, method: plan.method, cycle: plan.cycle },
      })
    })
  } catch (err) {
    await compensate(creds, reservation.id, remote.id)
    throw err
  }

  try {
    await importSubscriptionMonths(creds, reservation.id, remote.id, now)
  } catch (err) {
    // A assinatura já existe e está ativa: o que faltar entra pelo webhook e pela conciliação.
    console.warn(JSON.stringify({ level: 'warn', event: 'billing_activation_sync_failed', error: err instanceof Error ? err.name : 'unknown' }))
  }
  return { subscriptionId: reservation.id, dueDateNotice: previewActivation(i.firstDueDate).notice }
}

async function loadSubscription(id: string): Promise<BillingSubscription> {
  const sub = z.uuid().safeParse(id).success ? await prisma.billingSubscription.findUnique({ where: { id } }) : null
  if (sub === null) throw new DomainError('not_found', 'Mensalidade não encontrada.')
  return sub
}

/** Altera o valor no Asaas (e, se pedido, nos meses em aberto) e leva o resultado ao banco por eventos sintéticos. */
export async function changeSubscriptionValue(
  actor: PlatformAdminActor,
  subscriptionId: string,
  input: { valueCents: number; applyToOpen: boolean; version: number },
  now: Date,
): Promise<void> {
  assertPlatformAdmin(actor)
  const i = parse(changeValueSchema, input)
  await requireActiveAdmin(prisma, actor)
  const creds = await credsOrThrow()
  const sub = await loadSubscription(subscriptionId)
  if (sub.status !== 'ACTIVE' || sub.asaasSubscriptionId === null) throw invalidState('Só uma mensalidade ativa pode mudar de valor.')
  if (sub.version !== i.version) throw conflito()
  const asaasId = sub.asaasSubscriptionId
  // Confere versão e status sob a trava antes de chamar o Asaas: o que está velho falha sem tocar nele.
  await prisma.$transaction(async (tx) => {
    await requireActiveAdmin(tx, actor)
    await lockKeyRaw(tx, sub.businessId, 'billing', sub.businessId)
    const fresh = await tx.billingSubscription.findUnique({ where: { id: sub.id }, select: { status: true, version: true } })
    if (fresh?.status !== 'ACTIVE') throw invalidState('Só uma mensalidade ativa pode mudar de valor.')
    if (fresh.version !== i.version) throw conflito()
  })
  try {
    await integrations().asaas.updateSubscription(creds, asaasId, { valueCents: i.valueCents, updatePendingPayments: i.applyToOpen })
  } catch (err) {
    return fromGateway(err)
  }
  // O Asaas já mudou: nada daqui para a frente vai ao admin (nem admin desativado nem versão que andou). O valor local se
  // acerta pelo evento sintético, que lê a assinatura no Asaas; se nem a gravação der certo, a conciliação diária cobre.
  let eventIds: string[] = []
  try {
    eventIds = await prisma.$transaction(async (tx) => {
      await lockKeyRaw(tx, sub.businessId, 'billing', sub.businessId)
      const r = await tx.billingSubscription.updateMany({ where: { id: sub.id, status: 'ACTIVE', version: i.version }, data: { valueCents: i.valueCents, version: { increment: 1 } } })
      if (r.count !== 1) console.warn(JSON.stringify({ level: 'warn', event: 'billing_value_change_version_moved' }))
      await auditPlatform(tx, actor, {
        businessId: sub.businessId,
        action: 'billing.subscription_value_changed',
        targetType: 'billing_subscription',
        targetId: sub.id,
        metadata: { fromValueCents: sub.valueCents, toValueCents: i.valueCents, applyToOpen: i.applyToOpen },
      })
      const ids = [await recordSyntheticEvent(tx, { type: 'SUBSCRIPTION_UPDATED', subscriptionId: asaasId }, now)]
      if (i.applyToOpen) {
        const open = await tx.billingPayment.findMany({ where: { subscriptionId: sub.id, status: { in: [...OPEN_STATUSES] } }, select: { asaasPaymentId: true } })
        for (const p of open) ids.push(await recordSyntheticEvent(tx, { type: 'PAYMENT_UPDATED', paymentId: p.asaasPaymentId }, now))
      }
      return ids
    })
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', event: 'billing_value_change_record_failed', error: err instanceof Error ? err.name : 'unknown' }))
    return
  }
  for (const id of eventIds) {
    try {
      await processEvent(id)
    } catch (err) {
      console.warn(JSON.stringify({ level: 'warn', event: 'billing_value_change_events_failed', error: err instanceof Error ? err.name : 'unknown' }))
    }
  }
}

type CloseStage = 'done' | 'subscription_failed' | 'months_failed'

/**
 * `DELETE` da assinatura e de cada mês em aberto no Asaas (os locais e os que o Asaas lista); "já excluído" conta como feito. Diz onde parou: se a própria
 * assinatura não foi apagada, nada mudou no Asaas; se só algum mês falhou, a assinatura já não existe lá.
 */
async function closeInAsaas(creds: AsaasCreds, sub: BillingSubscription): Promise<CloseStage> {
  if (sub.asaasSubscriptionId === null) return 'done'
  try {
    await integrations().asaas.deleteSubscription(creds, sub.asaasSubscriptionId)
  } catch (err) {
    if (!(err instanceof IntegrationError)) throw err
    return 'subscription_failed'
  }
  try {
    const open = await prisma.billingPayment.findMany({ where: { subscriptionId: sub.id, status: { in: [...OPEN_STATUSES] } }, select: { asaasPaymentId: true } })
    await deleteOpenMonthsInAsaas(creds, sub.asaasSubscriptionId, open.map((p) => p.asaasPaymentId))
    return 'done'
  } catch (err) {
    if (!(err instanceof IntegrationError)) throw err
    return 'months_failed'
  }
}

type Author = { actor: PlatformAdminActor } | { actor: null }

async function auditCancel(tx: Tx, who: Author, sub: BillingSubscription, action: string): Promise<void> {
  const entry = { businessId: sub.businessId, action, targetType: 'billing_subscription', targetId: sub.id }
  if (who.actor !== null) return auditPlatform(tx, who.actor, entry)
  await tx.auditLog.create({ data: { ...entry, actorType: 'SYSTEM', actorId: null, actorName: 'Sistema', onBehalf: false, metadata: {} } })
}

/**
 * Grava o resultado do cancelamento sob a trava da loja (o admin foi conferido antes da chamada ao Asaas): `CANCELED` (com os
 * meses em aberto) ou `CANCEL_FAILED`. A linha pode já estar `CANCELED` se o aviso de exclusão do Asaas chegou antes: vale
 * igual (meses cancelados e auditoria gravados; sem sucesso, volta a `CANCEL_FAILED` para a conciliação terminar).
 */
async function recordCancel(who: Author, sub: BillingSubscription, ok: boolean, now: Date): Promise<'CANCELED' | 'CANCEL_FAILED'> {
  const status = ok ? 'CANCELED' : 'CANCEL_FAILED'
  await prisma.$transaction(async (tx) => {
    await lockKeyRaw(tx, sub.businessId, 'billing', sub.businessId)
    const current = await tx.billingSubscription.findUnique({ where: { id: sub.id }, select: { status: true, canceledAt: true } })
    if (current === null || (current.status !== 'ACTIVE' && current.status !== 'CANCEL_FAILED' && current.status !== 'CANCELED')) throw conflito()
    await tx.billingSubscription.update({
      where: { id: sub.id },
      data: { status, canceledAt: ok ? (current.canceledAt ?? now) : null, version: { increment: 1 } },
    })
    if (ok) {
      await tx.billingPayment.updateMany({ where: { subscriptionId: sub.id, status: { in: [...OPEN_STATUSES] } }, data: { status: 'CANCELED', version: { increment: 1 } } })
    }
    await auditCancel(tx, who, sub, ok ? 'billing.subscription_canceled' : 'billing.subscription_cancel_failed')
  })
  return status
}

async function cancelCore(
  actor: PlatformAdminActor,
  subscriptionId: string,
  input: { version: number },
  now: Date,
  keepOnSubscriptionFailure: boolean,
): Promise<'CANCELED' | 'CANCEL_FAILED' | 'UNCHANGED'> {
  assertPlatformAdmin(actor)
  const i = parse(versionOnlySchema, input)
  await requireActiveAdmin(prisma, actor)
  const creds = await credsOrThrow()
  const sub = await loadSubscription(subscriptionId)
  if ((sub.status !== 'ACTIVE' && sub.status !== 'CANCEL_FAILED') || sub.asaasSubscriptionId === null) throw invalidState('Esta mensalidade não pode ser cancelada.')
  if (sub.version !== i.version) throw conflito()
  const stage = await closeInAsaas(creds, sub)
  if (stage === 'subscription_failed' && keepOnSubscriptionFailure) return 'UNCHANGED'
  const ok = stage === 'done'
  // O Asaas já mudou: se a gravação local falhar, o admin não vê erro; a linha segue como estava e a conciliação refaz o cancelamento.
  try {
    return await recordCancel({ actor }, sub, ok, now)
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', event: 'billing_cancel_record_failed', error: err instanceof Error ? err.name : 'unknown' }))
    return ok ? 'CANCELED' : 'CANCEL_FAILED'
  }
}

/** Cancela a mensalidade (e os meses em aberto) no Asaas. Se o Asaas não confirmar, a linha fica `CANCEL_FAILED` e a conciliação tenta de novo. */
export async function cancelSubscription(
  actor: PlatformAdminActor,
  subscriptionId: string,
  input: { version: number },
  now: Date,
): Promise<{ status: 'CANCELED' | 'CANCEL_FAILED' }> {
  const status = await cancelCore(actor, subscriptionId, input, now, false)
  return { status: status === 'UNCHANGED' ? 'CANCEL_FAILED' : status }
}

/**
 * Cancelamento pedido pelo arquivamento da conta. Se o `DELETE` da própria assinatura falha, nada mudou no Asaas e a linha
 * continua como estava (`UNCHANGED`): não vira `CANCEL_FAILED`, para a conciliação não cancelar sozinha a mensalidade de uma
 * conta que continua ativa. Se a assinatura foi apagada e só algum mês falhou, vira `CANCEL_FAILED` (a conciliação só termina a limpeza).
 */
export async function cancelSubscriptionForArchive(
  actor: PlatformAdminActor,
  subscriptionId: string,
  input: { version: number },
  now: Date,
): Promise<{ status: 'CANCELED' | 'CANCEL_FAILED' | 'UNCHANGED' }> {
  return { status: await cancelCore(actor, subscriptionId, input, now, true) }
}

/** Conciliação diária: tenta de novo o cancelamento de cada `CANCEL_FAILED`. Devolve quantos terminaram `CANCELED`. */
export async function retryFailedCancellations(now: Date): Promise<number> {
  const rows = await prisma.billingSubscription.findMany({ where: { status: 'CANCEL_FAILED' }, orderBy: { updatedAt: 'asc' } })
  if (rows.length === 0) return 0
  const creds = await readAsaasCreds()
  if (creds === null) return 0
  let done = 0
  for (const sub of rows) {
    if (sub.asaasSubscriptionId === null) continue
    try {
      if ((await closeInAsaas(creds, sub)) === 'done') {
        await recordCancel({ actor: null }, sub, true, now)
        done++
      }
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', event: 'billing_cancel_retry_failed', error: err instanceof Error ? err.name : 'unknown' }))
    }
  }
  return done
}
