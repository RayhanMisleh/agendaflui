import 'server-only'
import { randomBytes } from 'node:crypto'
import type { Actor } from '@/server/auth/actor'
import { assertPlatformAdmin, requireActiveAdmin } from '@/server/auth/platform-actor'
import { lastFour, sealSecret } from '@/server/auth/secret-box'
import { areaLink } from '@/server/area-links'
import { prisma } from '@/server/db/client'
import type { AsaasEnvironment, AsaasWebhookStatus, BillingMethod, BillingSettings, Prisma } from '@/server/db/generated/client'
import { auditPlatform } from '@/server/domain/audit'
import { DomainError, isUniqueViolation, parse, z } from '@/server/domain/errors'
import { ASAAS_WEBHOOK_EVENTS, integrations, IntegrationError, type AsaasCreds } from '@/server/integrations'
import { ASAAS_KEY_AAD, hashWebhookToken, readAsaasCreds } from '../asaas-secrets'
import { DEFAULT_REMINDER_STEPS, reminderStepsSchema, type ReminderStepConfig } from './reminders'

/*
 * Configuração do Asaas no painel dev (Sistema > Asaas): a chave da conta da plataforma, o webhook, os padrões da mensalidade
 * e a régua. A chave é selada aqui (`secret-box.ts`, AAD `platform:asaas:api_key`) e nunca volta: a tela recebe só a situação e
 * os 4 últimos caracteres. A tabela tem uma linha só (`id = 1`); sem linha valem os padrões e a versão 0. Toda gravação confere
 * a versão e audita só nomes de campo. As chamadas ao Asaas ficam fora das transações.
 */

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>
type Tx = Prisma.TransactionClient

export type BillingSettingsView = {
  connected: boolean
  environment: AsaasEnvironment
  accountName: string | null
  apiKeyLast4: string | null
  /** `null`: não foi possível conferir a chave PIX. */
  pixKeyOk: boolean | null
  webhookStatus: AsaasWebhookStatus
  webhookUrl: string
  asaasNotifies: boolean
  defaultValueCents: number | null
  defaultDueDay: number | null
  defaultMethod: BillingMethod | null
  fineBp: number
  interestMonthBp: number
  suspensionReviewDays: number
  payableWindowDays: number
  reminderSteps: ReminderStepConfig[]
  /** Há customer ou assinatura gravados: o ambiente e a conta ficam travados. */
  hasBillingData: boolean
  version: number
}

const MSG_CONFLITO = 'Outra pessoa alterou a configuração do Asaas enquanto você editava. Recarregue a página e refaça a alteração.'
const MSG_CHAVE = 'Cole a chave de API do Asaas.'
const MSG_CHAVE_RECUSADA = 'O Asaas não aceitou esta chave. Confira se ela é deste ambiente e está ativa.'
const MSG_GATEWAY = 'Não foi possível falar com o Asaas agora. Tente de novo em instantes.'
const MSG_TRAVADO = 'Já existem cobranças neste ambiente e nesta conta do Asaas. Não é possível mudar de ambiente nem de conta.'
const MSG_NAO_CONECTADO = 'O Asaas não está conectado.'
const MSG_VALIDACAO = 'Confira os campos informados e tente de novo.'

const environmentSchema = z.enum(['SANDBOX', 'PRODUCTION'], 'Escolha o ambiente.')
const apiKeySchema = z.string(MSG_CHAVE).trim().min(10, MSG_CHAVE).max(300, MSG_CHAVE).regex(/^\S+$/, MSG_CHAVE)
const connectSchema = z.strictObject({ environment: environmentSchema, apiKey: apiKeySchema })
const replaceSchema = z.strictObject({ apiKey: apiKeySchema })
const defaultsSchema = z.strictObject({
  defaultValueCents: z.number('Informe um valor.').int('Informe um valor.').min(1, 'O valor precisa ser maior que zero.').max(100_000_000, 'Valor alto demais.').nullable(),
  defaultDueDay: z.number('Escolha o dia.').int('Escolha o dia.').min(1, 'Escolha um dia de 1 a 28.').max(28, 'Escolha um dia de 1 a 28.').nullable(),
  defaultMethod: z.enum(['PIX', 'BOLETO', 'PIX_BOLETO'], 'Escolha a forma de pagamento.').nullable(),
  fineBp: z.number('Informe a multa.').int('Informe a multa.').min(0, 'A multa vai de 0 a 2%.').max(200, 'A multa vai de 0 a 2%.'),
  interestMonthBp: z.number('Informe os juros.').int('Informe os juros.').min(0, 'Os juros vão de 0 a 1% ao mês.').max(100, 'Os juros vão de 0 a 1% ao mês.'),
  suspensionReviewDays: z.number('Informe os dias.').int('Informe os dias.').min(1, 'Informe de 1 a 90 dias.').max(90, 'Informe de 1 a 90 dias.'),
  payableWindowDays: z.number('Informe os dias.').int('Informe os dias.').min(0, 'Informe de 0 a 31 dias.').max(31, 'Informe de 0 a 31 dias.'),
  asaasNotifies: z.boolean(),
})
const confirmSchema = z.strictObject({ confirm: z.literal('sandbox', 'Digite sandbox para confirmar.') })

const conflito = (): DomainError => new DomainError('conflict', MSG_CONFLITO, { reason: 'stale_version' })
const naoConectado = (): DomainError => new DomainError('conflict', MSG_NAO_CONECTADO, { reason: 'billing_not_connected' })
const travado = (): DomainError => new DomainError('conflict', MSG_TRAVADO, { reason: 'billing_env_locked' })
const semConfirmacao = (): DomainError =>
  new DomainError('conflict', 'Não foi possível confirmar a conta do Asaas desta chave. Tente de novo em instantes.', { reason: 'billing_gateway' })

/**
 * A trava de ambiente e de conta. Quando `exigir`, só passa o mesmo ambiente e a mesma conta (o id da carteira, não o nome,
 * que é só para exibir); sem como confirmar a conta (`accountId` nulo), recusa por falha do Asaas.
 */
function conferirConta(atual: BillingSettings | null, exigir: boolean, environment: AsaasEnvironment, conta: Conta): void {
  if (!exigir || atual === null) return
  if (atual.environment !== environment) throw travado()
  if (conta.accountId === null) throw semConfirmacao()
  if (conta.accountId !== atual.asaasAccountId) throw travado()
}

/** Erro do Asaas para erro de domínio, sem nunca levar o texto do provedor. */
function falhaDoAsaas(err: unknown, campo: boolean): never {
  if (err instanceof IntegrationError) {
    if (err.code === 'revoked' && campo) throw new DomainError('validation', MSG_VALIDACAO, { fields: { apiKey: MSG_CHAVE_RECUSADA } })
    throw new DomainError('conflict', MSG_GATEWAY, { reason: 'billing_gateway' })
  }
  throw err
}

function passos(row: BillingSettings | null): ReminderStepConfig[] {
  const r = reminderStepsSchema.safeParse(row?.reminderSteps)
  return r.success && r.data.length > 0 ? r.data : DEFAULT_REMINDER_STEPS
}

function visao(row: BillingSettings | null, hasBillingData: boolean): BillingSettingsView {
  return {
    connected: row !== null && row.webhookStatus !== 'DISCONNECTED' && row.apiKeyEnc !== null,
    environment: row?.environment ?? 'SANDBOX',
    accountName: row?.accountName ?? null,
    apiKeyLast4: row?.apiKeyLast4 ?? null,
    pixKeyOk: row?.pixKeyOk ?? null,
    webhookStatus: row?.webhookStatus ?? 'DISCONNECTED',
    webhookUrl: areaLink('app', '/webhooks/asaas'),
    asaasNotifies: row?.asaasNotifies ?? false,
    defaultValueCents: row?.defaultValueCents ?? null,
    defaultDueDay: row?.defaultDueDay ?? null,
    defaultMethod: row?.defaultMethod ?? null,
    fineBp: row?.fineBp ?? 0,
    interestMonthBp: row?.interestMonthBp ?? 0,
    suspensionReviewDays: row?.suspensionReviewDays ?? 10,
    payableWindowDays: row?.payableWindowDays ?? 10,
    reminderSteps: passos(row),
    hasBillingData,
    version: row?.version ?? 0,
  }
}

async function temDados(db: Pick<Tx, 'billingCustomer' | 'billingSubscription'>): Promise<boolean> {
  const [clientes, assinaturas] = await Promise.all([db.billingCustomer.count({ take: 1 }), db.billingSubscription.count({ take: 1 })])
  return clientes + assinaturas > 0
}

async function temAssinaturaAberta(db: Pick<Tx, 'billingSubscription'>): Promise<boolean> {
  return (await db.billingSubscription.count({ where: { status: { in: ['CREATING', 'ACTIVE', 'CANCEL_FAILED'] } }, take: 1 })) > 0
}

type Plano = { data: Prisma.BillingSettingsUncheckedUpdateInput; action: string; fields: string[]; after?: (tx: Tx) => Promise<void> }

/** Corpo comum de toda gravação: admin ativo relido, versão conferida, linha gravada e auditoria na mesma transação. */
async function gravar(
  actor: PlatformAdminActor,
  version: number,
  mudar: (atual: BillingSettings | null, tx: Tx) => Promise<Plano>,
): Promise<BillingSettingsView> {
  assertPlatformAdmin(actor)
  const v = parse(z.number().int().min(0), version)
  try {
    return await prisma.$transaction(async (tx) => {
      await requireActiveAdmin(tx, actor)
      const atual = await tx.billingSettings.findUnique({ where: { id: 1 } })
      if ((atual?.version ?? 0) !== v) throw conflito()
      const plano = await mudar(atual, tx)
      let depois: BillingSettings
      if (atual === null) {
        depois = await tx.billingSettings.create({ data: { ...plano.data, id: 1 } as Prisma.BillingSettingsUncheckedCreateInput })
      } else {
        const r = await tx.billingSettings.updateMany({ where: { id: 1, version: v }, data: { ...plano.data, version: { increment: 1 } } })
        if (r.count === 0) throw conflito()
        depois = await tx.billingSettings.findUniqueOrThrow({ where: { id: 1 } })
      }
      if (plano.after) await plano.after(tx)
      await auditPlatform(tx, actor, {
        businessId: null,
        action: plano.action,
        targetType: 'billing_settings',
        targetId: '1',
        metadata: { fields: plano.fields },
      })
      return visao(depois, await temDados(tx))
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw conflito()
    throw err
  }
}

/** A situação da configuração, sem segredo. */
export async function getBillingSettings(actor: PlatformAdminActor): Promise<BillingSettingsView> {
  assertPlatformAdmin(actor)
  const [row, dados] = await Promise.all([prisma.billingSettings.findUnique({ where: { id: 1 } }), temDados(prisma)])
  return visao(row, dados)
}

type Conta = { accountName: string; pixKeyOk: boolean | null; accountId: string | null }

async function consultarConta(creds: AsaasCreds): Promise<Conta> {
  try {
    return await integrations().asaas.getAccount(creds)
  } catch (err) {
    return falhaDoAsaas(err, true)
  }
}

/** Testa a chave no Asaas, sem gravar nada. */
export async function testAsaasConnection(
  actor: PlatformAdminActor,
  input: { environment: AsaasEnvironment; apiKey: string },
): Promise<{ accountName: string; pixKeyOk: boolean | null }> {
  assertPlatformAdmin(actor)
  const i = parse(connectSchema, input)
  await requireActiveAdmin(prisma, actor)
  const { accountName, pixKeyOk } = await consultarConta({ apiKey: i.apiKey, environment: i.environment })
  return { accountName, pixKeyOk }
}

/** O e-mail do admin: vai no cadastro do webhook (o Asaas avisa por e-mail se a fila parar). */
async function emailDoAdmin(actor: PlatformAdminActor): Promise<string> {
  await requireActiveAdmin(prisma, actor)
  const a = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: actor.adminId }, select: { email: true } })
  return a.email
}

async function registrarWebhook(creds: AsaasCreds, email: string): Promise<{ id: string; authToken: string }> {
  const authToken = randomBytes(32).toString('hex')
  try {
    const { id } = await integrations().asaas.createWebhook(creds, { url: areaLink('app', '/webhooks/asaas'), email, authToken, events: ASAAS_WEBHOOK_EVENTS })
    return { id, authToken }
  } catch (err) {
    return falhaDoAsaas(err, false)
  }
}

/** Remove um webhook no Asaas sem nunca falhar (grava só o nome do erro no log). */
async function desfazerWebhook(creds: AsaasCreds, id: string): Promise<void> {
  try {
    await integrations().asaas.deleteWebhook(creds, id)
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'asaas_webhook_orphan', error: err instanceof Error ? err.name : 'unknown' }))
  }
}

/**
 * Conecta a conta: testa a chave, registra o webhook (com um `authToken` novo, só o hash fica) e grava tudo selado.
 * Com cobranças já gravadas, só aceita o mesmo ambiente e a mesma conta.
 */
export async function connectAsaas(
  actor: PlatformAdminActor,
  input: { environment: AsaasEnvironment; apiKey: string },
  version: number,
  now: Date,
): Promise<BillingSettingsView> {
  assertPlatformAdmin(actor)
  const i = parse(connectSchema, input)
  const v = parse(z.number().int().min(0), version)
  const email = await emailDoAdmin(actor)
  const antes = await prisma.billingSettings.findUnique({ where: { id: 1 } })
  if ((antes?.version ?? 0) !== v) throw conflito()
  const dados = await temDados(prisma)
  if (dados && antes !== null && antes.environment !== i.environment) throw travado()
  if (antes !== null && antes.webhookStatus !== 'DISCONNECTED') {
    throw new DomainError('conflict', 'O Asaas já está conectado. Desconecte antes de conectar de novo.', { reason: 'billing_invalid_state' })
  }

  const creds: AsaasCreds = { apiKey: i.apiKey, environment: i.environment }
  const conta = await consultarConta(creds)
  conferirConta(antes, dados, i.environment, conta)

  const webhook = await registrarWebhook(creds, email)
  try {
    return await gravar(actor, v, async (atual, tx) => {
      conferirConta(atual, await temDados(tx), i.environment, conta)
      if (atual !== null && atual.webhookStatus !== 'DISCONNECTED') {
        throw new DomainError('conflict', 'O Asaas já está conectado. Desconecte antes de conectar de novo.', { reason: 'billing_invalid_state' })
      }
      return {
        data: {
          environment: i.environment,
          apiKeyEnc: sealSecret(i.apiKey, ASAAS_KEY_AAD),
          apiKeyLast4: lastFour(i.apiKey),
          accountName: conta.accountName,
          asaasAccountId: conta.accountId,
          pixKeyOk: conta.pixKeyOk,
          verifiedAt: now,
          webhookId: webhook.id,
          webhookTokenHash: hashWebhookToken(webhook.authToken),
          webhookStatus: 'ACTIVE',
          webhookError: null,
        },
        action: 'billing.asaas_connected',
        fields: ['environment', 'apiKey', 'webhook'],
      }
    })
  } catch (err) {
    await desfazerWebhook(creds, webhook.id)
    throw err
  }
}

/** Troca a chave por outra da mesma conta e do mesmo ambiente. */
export async function replaceAsaasKey(actor: PlatformAdminActor, input: { apiKey: string }, version: number, now: Date): Promise<BillingSettingsView> {
  assertPlatformAdmin(actor)
  const i = parse(replaceSchema, input)
  const v = parse(z.number().int().min(0), version)
  await requireActiveAdmin(prisma, actor)
  const antes = await prisma.billingSettings.findUnique({ where: { id: 1 } })
  if ((antes?.version ?? 0) !== v) throw conflito()
  if (antes === null || antes.webhookStatus === 'DISCONNECTED') throw naoConectado()
  const creds: AsaasCreds = { apiKey: i.apiKey, environment: antes.environment }
  const conta = await consultarConta(creds)
  conferirConta(antes, true, antes.environment, conta)
  // Com o webhook em erro ou interrompido (chave revogada, por exemplo), a chave nova pede a conferência dele: reativa o que existe
  // ou registra um novo. Falha aqui não impede a troca: o aviso fica como está e a verificação periódica tenta de novo.
  let novo: { id: string; authToken: string } | null = null
  let webhookOk = false
  if (antes.webhookStatus !== 'ACTIVE') {
    try {
      const existente = antes.webhookId === null ? null : await integrations().asaas.getWebhook(creds, antes.webhookId)
      if (existente === null || antes.webhookId === null) novo = await registrarWebhook(creds, await emailDoAdmin(actor))
      else if (existente.interrupted || !existente.enabled) await integrations().asaas.reactivateWebhook(creds, antes.webhookId)
      webhookOk = true
    } catch (err) {
      console.warn(JSON.stringify({ level: 'warn', event: 'billing_key_replace_webhook_check_failed', error: err instanceof Error ? err.name : 'unknown' }))
    }
  }
  const criado = novo
  try {
    return await gravar(actor, v, async (atual) => {
      if (atual === null || atual.webhookStatus === 'DISCONNECTED') throw naoConectado()
      conferirConta(atual, true, antes.environment, conta)
      return {
        data: {
          apiKeyEnc: sealSecret(i.apiKey, ASAAS_KEY_AAD),
          apiKeyLast4: lastFour(i.apiKey),
          pixKeyOk: conta.pixKeyOk,
          verifiedAt: now,
          ...(webhookOk ? { webhookStatus: 'ACTIVE' as const, webhookError: null } : {}),
          ...(criado === null ? {} : { webhookId: criado.id, webhookTokenHash: hashWebhookToken(criado.authToken) }),
        },
        action: 'billing.asaas_key_replaced',
        fields: webhookOk ? ['apiKey', 'webhookStatus'] : ['apiKey'],
      }
    })
  } catch (err) {
    if (criado !== null) await desfazerWebhook(creds, criado.id)
    throw err
  }
}

/** Reativa o webhook no Asaas; se ele não existe mais, registra um novo (com `authToken` novo). */
export async function reactivateWebhook(actor: PlatformAdminActor, version: number, now: Date): Promise<BillingSettingsView> {
  void now
  assertPlatformAdmin(actor)
  const v = parse(z.number().int().min(0), version)
  const email = await emailDoAdmin(actor)
  const antes = await prisma.billingSettings.findUnique({ where: { id: 1 } })
  if ((antes?.version ?? 0) !== v) throw conflito()
  const creds = await readAsaasCreds()
  if (antes === null || creds === null) throw naoConectado()
  let novo: { id: string; authToken: string } | null = null
  try {
    const existente = antes.webhookId === null ? null : await integrations().asaas.getWebhook(creds, antes.webhookId)
    if (existente === null) novo = await registrarWebhook(creds, email)
    else if (antes.webhookId !== null) await integrations().asaas.reactivateWebhook(creds, antes.webhookId)
  } catch (err) {
    return falhaDoAsaas(err, false)
  }
  const criado = novo
  try {
    return await gravar(actor, v, async () => ({
      data: {
        webhookStatus: 'ACTIVE',
        webhookError: null,
        ...(criado === null ? {} : { webhookId: criado.id, webhookTokenHash: hashWebhookToken(criado.authToken) }),
      },
      action: 'billing.webhook_reactivated',
      fields: criado === null ? ['webhookStatus'] : ['webhookStatus', 'webhook'],
    }))
  } catch (err) {
    if (criado !== null) await desfazerWebhook(creds, criado.id)
    throw err
  }
}

/**
 * Esquece a chave e o webhook gravados e marca como desconectado. Recusa com assinaturas abertas; o ambiente e a conta continuam
 * gravados. O webhook só é removido no Asaas depois que a gravação deu certo (e sem bloquear se falhar): uma gravação recusada
 * nunca deixa a linha dizendo ACTIVE sem webhook. Um webhook que sobrar no Asaas aponta para um endereço que responde
 * "desconectado".
 */
export async function disconnectAsaas(actor: PlatformAdminActor, version: number, now: Date): Promise<BillingSettingsView> {
  void now
  assertPlatformAdmin(actor)
  const v = parse(z.number().int().min(0), version)
  await requireActiveAdmin(prisma, actor)
  const creds = await readAsaasCreds()
  let webhookId: string | null = null
  const view = await gravar(actor, v, async (atual, tx) => {
    if (atual === null || atual.webhookStatus === 'DISCONNECTED') throw naoConectado()
    // Trava a linha das configurações (a reserva de uma ativação faz o mesmo): uma ativação em curso é vista ou espera a desconexão.
    await tx.$queryRaw`select id from billing_settings where id = 1 for update`
    if (await temAssinaturaAberta(tx)) throw travado()
    webhookId = atual.webhookId
    return {
      data: { apiKeyEnc: null, apiKeyLast4: null, webhookId: null, webhookTokenHash: null, webhookStatus: 'DISCONNECTED', webhookError: null },
      action: 'billing.asaas_disconnected',
      fields: ['apiKey', 'webhook'],
    }
  })
  if (creds !== null && webhookId !== null) await desfazerWebhook(creds, webhookId)
  return view
}

/** Padrões da mensalidade, multa, juros, janelas e se o Asaas avisa o cliente. */
export async function saveBillingDefaults(
  actor: PlatformAdminActor,
  input: {
    defaultValueCents: number | null
    defaultDueDay: number | null
    defaultMethod: BillingMethod | null
    fineBp: number
    interestMonthBp: number
    suspensionReviewDays: number
    payableWindowDays: number
    asaasNotifies: boolean
  },
  version: number,
  now: Date,
): Promise<BillingSettingsView> {
  void now
  assertPlatformAdmin(actor)
  const i = parse(defaultsSchema, input)
  return gravar(actor, version, async () => ({
    data: i,
    action: 'billing.defaults_updated',
    fields: Object.keys(i),
  }))
}

/** As 6 etapas da régua: liga/desliga, dias e texto. */
export async function saveReminderSteps(actor: PlatformAdminActor, steps: ReminderStepConfig[], version: number, now: Date): Promise<BillingSettingsView> {
  void now
  assertPlatformAdmin(actor)
  const lista = parse(reminderStepsSchema, steps)
  return gravar(actor, version, async () => ({
    data: { reminderSteps: lista },
    action: 'billing.reminders_updated',
    fields: ['reminderSteps'],
  }))
}

/** Só no sandbox: apaga os lembretes, eventos, meses, assinaturas e customers locais (não chama o Asaas). */
export async function clearSandboxData(actor: PlatformAdminActor, input: { confirm: string }, version: number, now: Date): Promise<BillingSettingsView> {
  void now
  assertPlatformAdmin(actor)
  parse(confirmSchema, input)
  return gravar(actor, version, async (atual) => {
    if (atual === null) throw naoConectado()
    if (atual.environment !== 'SANDBOX') {
      throw new DomainError('conflict', 'Só dá para limpar os dados de teste no ambiente de testes (sandbox).', { reason: 'billing_invalid_state' })
    }
    return {
      data: {},
      action: 'billing.sandbox_cleared',
      fields: ['reminders', 'events', 'payments', 'subscriptions', 'customers'],
      after: async (tx) => {
        await tx.billingReminder.deleteMany({})
        await tx.billingEvent.deleteMany({})
        await tx.billingPayment.deleteMany({})
        await tx.billingSubscription.deleteMany({})
        await tx.billingCustomer.deleteMany({})
      },
    }
  })
}
