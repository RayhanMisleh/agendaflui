import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { openSecret } from '@/server/auth/secret-box'
import { prisma } from '@/server/db/client'
import { checkWebhookToken, readAsaasCreds } from '@/server/domain/platform/asaas-secrets'
import {
  clearSandboxData,
  connectAsaas,
  disconnectAsaas,
  getBillingSettings,
  reactivateWebhook,
  replaceAsaasKey,
  saveBillingDefaults,
  saveReminderSteps,
  testAsaasConnection,
} from '@/server/domain/platform/billing/settings'
import { DEFAULT_REMINDER_STEPS } from '@/server/domain/platform/billing/reminders'
import { fakeAsaas, type FakeAsaas } from '@/server/integrations/fakes'
import { IntegrationError, setIntegrationsForTests } from '@/server/integrations'
import { resetDb } from '../setup/db'
import { domainError } from '../setup/expect'
import { makeBusiness, makePlatformAdmin } from '../setup/factories'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

// Valores inventados só para este teste.
const CHAVE = '$aact_test_chave_inventada_0123456789_wxyz'
const CHAVE_2 = '$aact_test_outra_chave_inventada_9876_qrst'
const NOW = new Date('2026-12-07T15:00:00Z')

let admin: PlatformAdminActor
let fake: FakeAsaas

const padroes = {
  defaultValueCents: 9900,
  defaultDueDay: 10,
  defaultMethod: 'PIX_BOLETO' as const,
  fineBp: 200,
  interestMonthBp: 100,
  suspensionReviewDays: 10,
  payableWindowDays: 10,
  asaasNotifies: false,
}

async function criarAssinatura(status: 'ACTIVE' | 'CANCELED' = 'ACTIVE'): Promise<void> {
  const b = await makeBusiness()
  await prisma.billingSubscription.create({
    data: { businessId: b.id, status, valueCents: 9900, firstDueDate: new Date('2026-12-10'), method: 'PIX' },
  })
}

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
  fake = fakeAsaas()
  setIntegrationsForTests({ asaas: fake })
})

afterEach(() => setIntegrationsForTests(null))

describe('configuração do Asaas no dev', () => {
  test('sem linha: padrões e versão 0', async () => {
    const v = await getBillingSettings(admin)
    expect(v).toMatchObject({ connected: false, environment: 'SANDBOX', webhookStatus: 'DISCONNECTED', version: 0, hasBillingData: false, apiKeyLast4: null })
    expect(v.webhookUrl).toMatch(/\/webhooks\/asaas$/)
    expect(v.reminderSteps).toEqual(DEFAULT_REMINDER_STEPS)
  })

  test('só admin ativo', async () => {
    const intruso = { kind: 'system' } as unknown as PlatformAdminActor
    expect((await domainError(getBillingSettings(intruso))).code).toBe('forbidden')
    expect((await domainError(connectAsaas(intruso, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW))).code).toBe('forbidden')
    await prisma.platformAdmin.update({ where: { id: admin.adminId }, data: { active: false } })
    expect((await domainError(connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW))).code).toBe('forbidden')
    expect(fake.calls.filter((c) => c.op === 'createWebhook')).toHaveLength(0)
  })

  test('testAsaasConnection devolve o nome da conta e a situação da chave PIX, sem gravar', async () => {
    expect(await testAsaasConnection(admin, { environment: 'SANDBOX', apiKey: CHAVE })).toEqual({ accountName: 'Conta Asaas (falsa)', pixKeyOk: true })
    fake.account.pixKeyOk = null
    expect((await testAsaasConnection(admin, { environment: 'SANDBOX', apiKey: CHAVE })).pixKeyOk).toBeNull()
    expect(await prisma.billingSettings.count()).toBe(0)
  })

  test('chave recusada pelo Asaas vira erro no campo, sem texto do provedor', async () => {
    fake.failNext('getAccount', new IntegrationError('revoked', 'texto do provedor'))
    const e = await domainError(testAsaasConnection(admin, { environment: 'SANDBOX', apiKey: CHAVE }))
    expect(e.code).toBe('validation')
    expect(e.fields).toHaveProperty('apiKey')
    expect(JSON.stringify(e)).not.toContain('provedor')
    fake.failNext('getAccount', new IntegrationError('unavailable', 'texto do provedor'))
    const e2 = await domainError(testAsaasConnection(admin, { environment: 'SANDBOX', apiKey: CHAVE }))
    expect(e2.reason).toBe('billing_gateway')
    expect(e2.message).not.toContain('provedor')
  })

  test('connectAsaas grava selado, registra o webhook e a tela nunca recebe a chave', async () => {
    const v = await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    expect(v).toMatchObject({ connected: true, environment: 'SANDBOX', accountName: 'Conta Asaas (falsa)', apiKeyLast4: CHAVE.slice(-4), pixKeyOk: true, webhookStatus: 'ACTIVE' })
    expect(v.version).toBe(1)
    expect(JSON.stringify(v)).not.toContain(CHAVE)
    const linha = await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })
    expect(linha.apiKeyEnc).toMatch(/^v1\./)
    expect(openSecret(linha.apiKeyEnc ?? '', 'platform:asaas:api_key')).toBe(CHAVE)
    expect(JSON.stringify(await prisma.$queryRaw<unknown[]>`select * from billing_settings`)).not.toContain(CHAVE)

    const chamada = fake.calls.find((c) => c.op === 'createWebhook')
    const args = chamada?.args as { url: string; email: string; authToken: string; events: string[] }
    expect(args.url).toMatch(/\/webhooks\/asaas$/)
    expect(args.url).toBe(v.webhookUrl)
    expect(args.authToken).toMatch(/^[0-9a-f]{64}$/)
    expect(args.email).toContain('@')
    expect(linha.webhookTokenHash).toBe(createHash('sha256').update(args.authToken).digest('hex'))
    expect(linha.webhookId).toBeTruthy()

    const auditoria = JSON.stringify(await prisma.auditLog.findMany({ where: { action: 'billing.asaas_connected' } }))
    expect(auditoria).toContain('billing.asaas_connected')
    expect(auditoria).not.toContain(CHAVE)
    expect(auditoria).not.toContain(args.authToken)
    expect(JSON.stringify(await getBillingSettings(admin))).not.toContain(CHAVE)
  })

  test('pixKeyOk nulo fica nulo', async () => {
    fake.account.pixKeyOk = null
    const v = await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    expect(v.pixKeyOk).toBeNull()
  })

  test('versão errada: stale_version, sem webhook órfão', async () => {
    expect((await domainError(connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 3, NOW))).reason).toBe('stale_version')
    expect(fake.webhooks.size).toBe(0)
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    expect((await domainError(saveBillingDefaults(admin, padroes, 0, NOW))).reason).toBe('stale_version')
    expect((await domainError(saveReminderSteps(admin, DEFAULT_REMINDER_STEPS, 0, NOW))).reason).toBe('stale_version')
  })

  test('com assinatura ativa, outro ambiente e desconectar são recusados', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    await criarAssinatura('ACTIVE')
    expect((await getBillingSettings(admin)).hasBillingData).toBe(true)
    expect((await domainError(connectAsaas(admin, { environment: 'PRODUCTION', apiKey: CHAVE }, 1, NOW))).reason).toBe('billing_env_locked')
    expect((await domainError(disconnectAsaas(admin, 1, NOW))).reason).toBe('billing_env_locked')
    expect(fake.calls.filter((c) => c.op === 'deleteWebhook')).toHaveLength(0)
    expect((await getBillingSettings(admin)).connected).toBe(true)
  })

  test('desconectado com dados, reconectar em outro ambiente ou outra conta é recusado; o mesmo vale', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    await criarAssinatura('CANCELED')
    const v = await disconnectAsaas(admin, 1, NOW)
    expect(v).toMatchObject({ connected: false, webhookStatus: 'DISCONNECTED', environment: 'SANDBOX', apiKeyLast4: null })
    expect(fake.webhooks.size).toBe(0)
    expect(await readAsaasCreds()).toBeNull()
    expect((await domainError(connectAsaas(admin, { environment: 'PRODUCTION', apiKey: CHAVE }, 2, NOW))).reason).toBe('billing_env_locked')
    fake.account.accountId = 'wallet_outra'
    expect((await domainError(connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 2, NOW))).reason).toBe('billing_env_locked')
    fake.account.accountId = null
    expect((await domainError(connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 2, NOW))).reason).toBe('billing_gateway')
    fake.account.accountId = 'wallet_fake_1'
    expect((await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 2, NOW)).connected).toBe(true)
  })

  test('sem dados de cobrança, desconectar e trocar de ambiente é livre', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    await disconnectAsaas(admin, 1, NOW)
    const v = await connectAsaas(admin, { environment: 'PRODUCTION', apiKey: CHAVE_2 }, 2, NOW)
    expect(v).toMatchObject({ connected: true, environment: 'PRODUCTION' })
    const acoes = (await prisma.auditLog.findMany({ select: { action: true } })).map((a) => a.action)
    expect(acoes).toEqual(expect.arrayContaining(['billing.asaas_connected', 'billing.asaas_disconnected']))
  })

  test('conectar já conectado é recusado', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    expect((await domainError(connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 1, NOW))).reason).toBe('billing_invalid_state')
  })

  test('replaceAsaasKey: mesma conta troca; outra conta é recusada', async () => {
    expect((await domainError(replaceAsaasKey(admin, { apiKey: CHAVE_2 }, 0, NOW))).reason).toBe('billing_not_connected')
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    fake.account.accountId = 'wallet_outra'
    expect((await domainError(replaceAsaasKey(admin, { apiKey: CHAVE_2 }, 1, NOW))).reason).toBe('billing_env_locked')
    expect(await readAsaasCreds()).toEqual({ apiKey: CHAVE, environment: 'SANDBOX' })
    fake.account.accountId = null
    expect((await domainError(replaceAsaasKey(admin, { apiKey: CHAVE_2 }, 1, NOW))).reason).toBe('billing_gateway')
    fake.account.accountId = 'wallet_fake_1'
    const v = await replaceAsaasKey(admin, { apiKey: CHAVE_2 }, 1, NOW)
    expect(v.apiKeyLast4).toBe(CHAVE_2.slice(-4))
    expect(JSON.stringify(v)).not.toContain(CHAVE_2)
    expect(await readAsaasCreds()).toEqual({ apiKey: CHAVE_2, environment: 'SANDBOX' })
    const auditoria = JSON.stringify(await prisma.auditLog.findMany({ where: { action: 'billing.asaas_key_replaced' } }))
    expect(auditoria).toContain('billing.asaas_key_replaced')
    expect(auditoria).not.toContain(CHAVE_2)
  })

  test('replaceAsaasKey com o webhook em ERRO (chave revogada): confere o webhook e volta a ACTIVE', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'ERROR', webhookError: 'revoked' } })
    const v = await replaceAsaasKey(admin, { apiKey: CHAVE_2 }, 1, NOW)
    expect(v.webhookStatus).toBe('ACTIVE')
    expect(await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({ webhookStatus: 'ACTIVE', webhookError: null })
  })

  test('replaceAsaasKey com o webhook interrompido ou apagado: reativa ou registra um novo', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    const { webhookId } = await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'INTERRUPTED' } })
    fake.webhooks.set(webhookId!, { ...fake.webhooks.get(webhookId!)!, interrupted: true, enabled: false })
    await replaceAsaasKey(admin, { apiKey: CHAVE_2 }, 1, NOW)
    expect(fake.webhooks.get(webhookId!)).toMatchObject({ interrupted: false, enabled: true })
    expect((await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })).webhookStatus).toBe('ACTIVE')

    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'ERROR', webhookError: 'webhook_missing' } })
    fake.webhooks.delete(webhookId!)
    await replaceAsaasKey(admin, { apiKey: CHAVE }, 2, NOW)
    const depois = await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })
    expect(depois).toMatchObject({ webhookStatus: 'ACTIVE', webhookError: null })
    expect(depois.webhookId).not.toBe(webhookId)
    expect(fake.webhooks.has(depois.webhookId!)).toBe(true)
  })

  test('a trava de conta usa o id da conta, não o nome: mesmo nome com outro id é recusado', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    expect((await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })).asaasAccountId).toBe('wallet_fake_1')
    fake.account.accountId = 'wallet_outra'
    expect(fake.account.accountName).toBe('Conta Asaas (falsa)')
    expect((await domainError(replaceAsaasKey(admin, { apiKey: CHAVE_2 }, 1, NOW))).reason).toBe('billing_env_locked')
  })

  test('sem dados de cobrança, conectar com id de conta nulo é permitido e grava nulo', async () => {
    fake.account.accountId = null
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    expect((await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })).asaasAccountId).toBeNull()
  })

  test('com dados de cobrança e id gravado nulo, reconectar é recusado (não dá para confirmar a conta)', async () => {
    fake.account.accountId = null
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    await criarAssinatura('CANCELED')
    await disconnectAsaas(admin, 1, NOW)
    expect((await domainError(connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 2, NOW))).reason).toBe('billing_gateway')
  })

  test('testAsaasConnection e replaceAsaasKey: admin desativado é recusado antes de qualquer chamada ao Asaas', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    await prisma.platformAdmin.update({ where: { id: admin.adminId }, data: { active: false } })
    const antes = fake.calls.filter((c) => c.op === 'getAccount').length
    expect((await domainError(testAsaasConnection(admin, { environment: 'SANDBOX', apiKey: CHAVE }))).code).toBe('forbidden')
    expect((await domainError(replaceAsaasKey(admin, { apiKey: CHAVE_2 }, 1, NOW))).code).toBe('forbidden')
    expect(fake.calls.filter((c) => c.op === 'getAccount')).toHaveLength(antes)
  })

  test('disconnectAsaas: versão velha não remove o webhook; sucesso remove depois de gravar; falha ao remover não impede', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    const linha = await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })
    expect((await domainError(disconnectAsaas(admin, 0, NOW))).reason).toBe('stale_version')
    expect(fake.webhooks.size).toBe(1)
    expect(fake.calls.filter((c) => c.op === 'deleteWebhook')).toHaveLength(0)
    expect(await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } })).toEqual(linha)

    fake.failNext('deleteWebhook', new IntegrationError('unavailable', 'fora do ar'))
    const v = await disconnectAsaas(admin, 1, NOW)
    expect(v.connected).toBe(false)
    expect(fake.calls.filter((c) => c.op === 'deleteWebhook')).toHaveLength(1)

    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 2, NOW)
    await disconnectAsaas(admin, 3, NOW)
    expect(fake.calls.filter((c) => c.op === 'deleteWebhook')).toHaveLength(2)
    expect([...fake.webhooks.keys()]).toHaveLength(1)
  })

  test('disconnectAsaas com assinatura aberta no meio: recusa e o webhook continua', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    await criarAssinatura('ACTIVE')
    expect((await domainError(disconnectAsaas(admin, 1, NOW))).reason).toBe('billing_env_locked')
    expect(fake.webhooks.size).toBe(1)
  })

  test('reactivateWebhook reativa no Asaas e volta para ACTIVE', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'INTERRUPTED' } })
    const v = await reactivateWebhook(admin, 1, NOW)
    expect(v.webhookStatus).toBe('ACTIVE')
    expect(fake.calls.some((c) => c.op === 'reactivateWebhook')).toBe(true)
  })

  test('checkWebhookToken', async () => {
    expect(await checkWebhookToken('qualquer')).toBe('disconnected')
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    const token = (fake.calls.find((c) => c.op === 'createWebhook')?.args as { authToken: string }).authToken
    expect(await checkWebhookToken(token)).toBe('ok')
    expect(await checkWebhookToken('errado')).toBe('invalid')
    expect(await checkWebhookToken(null)).toBe('invalid')
    await disconnectAsaas(admin, 1, NOW)
    expect(await checkWebhookToken(token)).toBe('disconnected')
  })

  test('readAsaasCreds com selo que não abre devolve null', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    await prisma.billingSettings.update({ where: { id: 1 }, data: { apiKeyEnc: 'v1.lixo' } })
    expect(await readAsaasCreds()).toBeNull()
  })

  test('saveBillingDefaults valida e grava', async () => {
    const v = await saveBillingDefaults(admin, padroes, 0, NOW)
    expect(v).toMatchObject({ defaultValueCents: 9900, defaultDueDay: 10, defaultMethod: 'PIX_BOLETO', fineBp: 200, interestMonthBp: 100, version: 1 })
    const e = await domainError(saveBillingDefaults(admin, { ...padroes, fineBp: 201, defaultDueDay: 29 }, 1, NOW))
    expect(e.code).toBe('validation')
    expect(e.fields).toHaveProperty('fineBp')
    expect(e.fields).toHaveProperty('defaultDueDay')
    const semPadrao = await saveBillingDefaults(admin, { ...padroes, defaultValueCents: null, defaultDueDay: null, defaultMethod: null }, 1, NOW)
    expect(semPadrao.defaultValueCents).toBeNull()
    const auditoria = await prisma.auditLog.findFirstOrThrow({ where: { action: 'billing.defaults_updated' } })
    expect(Object.keys(auditoria.metadata as object)).toEqual(['fields'])
  })

  test('saveReminderSteps recusa variável desconhecida no campo do texto', async () => {
    const passos = DEFAULT_REMINDER_STEPS.map((s, i) => (i === 1 ? { ...s, text: 'Seu CPF é {cpf}' } : s))
    const e = await domainError(saveReminderSteps(admin, passos, 0, NOW))
    expect(e.code).toBe('validation')
    expect(e.fields).toHaveProperty('1.text')
    const v = await saveReminderSteps(admin, DEFAULT_REMINDER_STEPS.map((s) => (s.step === 'PAID' ? { ...s, enabled: false } : s)), 0, NOW)
    expect(v.reminderSteps.find((s) => s.step === 'PAID')?.enabled).toBe(false)
    expect((await getBillingSettings(admin)).reminderSteps.find((s) => s.step === 'PAID')?.enabled).toBe(false)
  })

  test('clearSandboxData: recusa em produção ou sem confirmação; no sandbox apaga os dados locais', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    const b = await makeBusiness()
    await prisma.billingCustomer.create({ data: { businessId: b.id, environment: 'SANDBOX', asaasCustomerId: 'cus_1', document: '12345678909', publicToken: 'tok1' } })
    const sub = await prisma.billingSubscription.create({ data: { businessId: b.id, status: 'ACTIVE', valueCents: 9900, firstDueDate: new Date('2026-12-10'), method: 'PIX' } })
    const pay = await prisma.billingPayment.create({
      data: { businessId: b.id, subscriptionId: sub.id, asaasPaymentId: 'pay_1', dueDate: new Date('2026-12-10'), originalDueDate: new Date('2026-12-10'), valueCents: 9900, status: 'PENDING' },
    })
    await prisma.billingReminder.create({ data: { paymentId: pay.id, businessId: b.id, step: 'BEFORE', status: 'SENT' } })
    await prisma.billingEvent.create({ data: { eventId: 'evt_1', type: 'PAYMENT_CREATED', payload: {} } })

    expect((await domainError(clearSandboxData(admin, { confirm: 'outra coisa' }, 1, NOW))).fields).toHaveProperty('confirm')
    expect(await prisma.billingSubscription.count()).toBe(1)
    const chamadasAntes = fake.calls.length
    const v = await clearSandboxData(admin, { confirm: 'sandbox' }, 1, NOW)
    expect(v.hasBillingData).toBe(false)
    expect(
      await Promise.all([prisma.billingReminder.count(), prisma.billingEvent.count(), prisma.billingPayment.count(), prisma.billingSubscription.count(), prisma.billingCustomer.count()]),
    ).toEqual([0, 0, 0, 0, 0])
    expect(fake.calls.length).toBe(chamadasAntes)
    expect(await prisma.auditLog.count({ where: { action: 'billing.sandbox_cleared' } })).toBe(1)

    await prisma.billingSettings.update({ where: { id: 1 }, data: { environment: 'PRODUCTION' } })
    await prisma.billingEvent.create({ data: { eventId: 'evt_2', type: 'PAYMENT_CREATED', payload: {} } })
    const e = await domainError(clearSandboxData(admin, { confirm: 'sandbox' }, 2, NOW))
    expect(e.reason).toBe('billing_invalid_state')
    expect(await prisma.billingEvent.count()).toBe(1)
  })

  test('do sandbox para a produção: limpar os dados conectado, desconectar e conectar com a chave de produção', async () => {
    await connectAsaas(admin, { environment: 'SANDBOX', apiKey: CHAVE }, 0, NOW)
    const b = await makeBusiness()
    await prisma.billingCustomer.create({ data: { businessId: b.id, environment: 'SANDBOX', asaasCustomerId: 'cus_1', document: '12345678909', publicToken: 'tok1' } })
    await prisma.billingSubscription.create({ data: { businessId: b.id, status: 'CANCELED', valueCents: 9900, firstDueDate: new Date('2026-12-10'), method: 'PIX' } })
    // Com dados de teste gravados, a produção está travada.
    expect((await domainError(connectAsaas(admin, { environment: 'PRODUCTION', apiKey: CHAVE_2 }, (await getBillingSettings(admin)).version, NOW))).reason).toBe('billing_env_locked')
    await clearSandboxData(admin, { confirm: 'sandbox' }, (await getBillingSettings(admin)).version, NOW)
    await disconnectAsaas(admin, (await getBillingSettings(admin)).version, NOW)
    const v = await connectAsaas(admin, { environment: 'PRODUCTION', apiKey: CHAVE_2 }, (await getBillingSettings(admin)).version, NOW)
    expect(v).toMatchObject({ connected: true, environment: 'PRODUCTION' })
  })
})
