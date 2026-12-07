import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { prisma } from '@/server/db/client'
import { fakeAsaas, type FakeAsaas } from '@/server/integrations/fakes'
import { IntegrationError, setIntegrationsForTests } from '@/server/integrations'
import { resetDb } from '../setup/db'
import { makeBusiness, makePlatformAdmin } from '../setup/factories'

const guards = vi.hoisted(() => ({ requirePlatformAdmin: vi.fn() }))
vi.mock('@/server/auth/guards', () => guards)
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }))
vi.mock('next/cache', () => cache)

import {
  conectarAsaas,
  desconectarAsaas,
  limparSandbox,
  reativarWebhook,
  salvarPadroes,
  salvarRegua,
  testarConexao,
  trocarChave,
} from '@/app/dev/(app)/sistema/asaas/actions'
import { getBillingSettings } from '@/server/domain/platform/billing/settings'
import { DEFAULT_REMINDER_STEPS } from '@/server/domain/platform/billing/reminders'
import type { FormState } from '@/app/_lib/form-state'

// Valores inventados só para este teste.
const CHAVE = '$aact_test_chave_inventada_0123456789_wxyz'
const CHAVE_2 = '$aact_test_outra_chave_inventada_9876_qrst'

const ini = { ok: false, message: null, fields: {}, values: {} } as FormState<Record<string, string>> as never

function form(campos: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(campos)) fd.set(k, v)
  return fd
}

let fake: FakeAsaas
let adminAtual: { adminId: string; name: string }

beforeEach(async () => {
  await resetDb()
  const admin = await makePlatformAdmin()
  adminAtual = { adminId: admin.id, name: admin.name }
  guards.requirePlatformAdmin.mockResolvedValue({ kind: 'platform_admin', ...adminAtual })
  fake = fakeAsaas()
  setIntegrationsForTests({ asaas: fake })
})
afterEach(() => {
  guards.requirePlatformAdmin.mockReset()
  cache.revalidatePath.mockReset()
  setIntegrationsForTests(null)
})

const ator = () => ({ kind: 'platform_admin' as const, ...adminAtual })

/** O estado devolvido não pode trazer a chave, nem nos valores nem nas mensagens. */
function semChave(estado: unknown, ...proibidos: string[]): void {
  const json = JSON.stringify(estado)
  for (const p of proibidos) expect(json).not.toContain(p)
  expect((estado as { values: Record<string, string> }).values).not.toHaveProperty('apiKey')
}

const PADROES = { version: '0', value: '99,00', dueDay: '10', method: 'PIX', fine: '2', interest: '1', reviewDays: '10', payableDays: '10' }

describe('conexão', () => {
  test('testarConexao devolve conta e PIX, sem gravar nem revalidar', async () => {
    const r = await testarConexao(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    expect(r.ok).toBe(true)
    expect(r.values.testAccount).toBe('Conta Asaas (falsa)')
    expect(r.values.testPix).toBe('ok')
    semChave(r, CHAVE)
    expect(await prisma.billingSettings.count()).toBe(0)
  })

  test('testarConexao com chave recusada: erro no campo da chave', async () => {
    fake.failNext('getAccount', new IntegrationError('revoked', 'texto do provedor'))
    const r = await testarConexao(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    expect(r.ok).toBe(false)
    expect(r.fields).toHaveProperty('apiKey')
    semChave(r, CHAVE, 'provedor')
  })

  test('conectarAsaas grava, revalida e o estado devolvido não contém a chave', async () => {
    const r = await conectarAsaas(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    expect(r.ok).toBe(true)
    expect(r.values.version).toBe('1')
    semChave(r, CHAVE, CHAVE.slice(-4))
    expect(cache.revalidatePath).toHaveBeenCalledWith('/dev/sistema/asaas')
    const v = await getBillingSettings(ator())
    expect(v).toMatchObject({ connected: true, apiKeyLast4: CHAVE.slice(-4), webhookStatus: 'ACTIVE' })
  })

  test('conectarAsaas sem chave: erro no campo e nada gravado', async () => {
    const r = await conectarAsaas(ini, form({ version: '0', environment: 'SANDBOX', apiKey: '' }))
    expect(r.ok).toBe(false)
    expect(r.fields).toHaveProperty('apiKey')
    expect(await prisma.billingSettings.count()).toBe(0)
  })

  test('trocarChave com a mesma conta troca; com conta diferente avisa que está travado', async () => {
    await conectarAsaas(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    const ok = await trocarChave(ini, form({ version: '1', apiKey: CHAVE_2 }))
    expect(ok.ok).toBe(true)
    semChave(ok, CHAVE_2)
    expect((await getBillingSettings(ator())).apiKeyLast4).toBe(CHAVE_2.slice(-4))

    fake.account.accountId = 'outra-conta'
    const r = await trocarChave(ini, form({ version: String(ok.values.version), apiKey: CHAVE }))
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/não é possível mudar/i)
  })

  test('conectarAsaas em outro ambiente com dados de cobrança: travado', async () => {
    await conectarAsaas(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    const b = await makeBusiness()
    await prisma.billingCustomer.create({ data: { businessId: b.id, environment: 'SANDBOX', asaasCustomerId: 'cus_1', document: '12345678909', publicToken: `tok_${b.id}` } })
    const r = await conectarAsaas(ini, form({ version: '1', environment: 'PRODUCTION', apiKey: CHAVE_2 }))
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/não é possível mudar/i)
    expect((await getBillingSettings(ator())).environment).toBe('SANDBOX')
  })

  test('reativarWebhook volta o webhook interrompido para ativo', async () => {
    await conectarAsaas(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'INTERRUPTED' } })
    const r = await reativarWebhook(ini, form({ version: '1' }))
    expect(r.ok).toBe(true)
    expect((await getBillingSettings(ator())).webhookStatus).toBe('ACTIVE')
  })

  test('desconectarAsaas desconecta; com assinatura aberta recusa', async () => {
    await conectarAsaas(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    const b = await makeBusiness()
    await prisma.billingSubscription.create({ data: { businessId: b.id, status: 'ACTIVE', valueCents: 9900, firstDueDate: new Date('2026-12-10'), method: 'PIX' } })
    const recusa = await desconectarAsaas(ini, form({ version: '1' }))
    expect(recusa.ok).toBe(false)
    await prisma.billingSubscription.deleteMany({})
    const r = await desconectarAsaas(ini, form({ version: '1' }))
    expect(r.ok).toBe(true)
    expect((await getBillingSettings(ator())).connected).toBe(false)
  })

  test('versão antiga: aviso de conflito', async () => {
    await conectarAsaas(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    const r = await reativarWebhook(ini, form({ version: '0' }))
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/Recarregue/)
  })
})

describe('padrões', () => {
  test('salva e converte multa e juros de % para pontos-base', async () => {
    const r = await salvarPadroes(ini, form({ ...PADROES, fine: '1,5', interest: '0,75', asaasNotifies: 'on' }))
    expect(r.ok).toBe(true)
    expect(await getBillingSettings(ator())).toMatchObject({ defaultValueCents: 9900, defaultDueDay: 10, defaultMethod: 'PIX', fineBp: 150, interestMonthBp: 75, asaasNotifies: true })
  })

  test('asaasNotifies presente e vazio grava falso (a chave sempre vem no formulário)', async () => {
    await salvarPadroes(ini, form({ ...PADROES, asaasNotifies: 'on' }))
    expect((await getBillingSettings(ator())).asaasNotifies).toBe(true)
    const r = await salvarPadroes(ini, form({ ...PADROES, version: '1', asaasNotifies: '' }))
    expect(r.ok).toBe(true)
    expect((await getBillingSettings(ator())).asaasNotifies).toBe(false)
  })

  test('dias com notação científica ou hexadecimal são recusados', async () => {
    const a = await salvarPadroes(ini, form({ ...PADROES, reviewDays: '1e1' }))
    expect(a.ok).toBe(false)
    const b = await salvarPadroes(ini, form({ ...PADROES, payableDays: '0x10' }))
    expect(b.ok).toBe(false)
    expect(await prisma.billingSettings.count()).toBe(0)
  })

  test('campos opcionais em branco viram sem padrão', async () => {
    const r = await salvarPadroes(ini, form({ ...PADROES, value: '', dueDay: '', method: '' }))
    expect(r.ok).toBe(true)
    expect(await getBillingSettings(ator())).toMatchObject({ defaultValueCents: null, defaultDueDay: null, defaultMethod: null, asaasNotifies: false })
  })

  test('multa 2,5: erro no campo da multa e nada gravado', async () => {
    const r = await salvarPadroes(ini, form({ ...PADROES, fine: '2,5' }))
    expect(r.ok).toBe(false)
    expect(r.fields).toHaveProperty('fine')
    expect(r.values.fine).toBe('2,5')
    expect(await prisma.billingSettings.count()).toBe(0)
  })

  test('valor e juros inválidos: erro em cada campo', async () => {
    const r = await salvarPadroes(ini, form({ ...PADROES, value: 'abc' }))
    expect(r.fields).toHaveProperty('value')
    const j = await salvarPadroes(ini, form({ ...PADROES, interest: '1,5' }))
    expect(j.fields).toHaveProperty('interest')
    const d = await salvarPadroes(ini, form({ ...PADROES, reviewDays: '' }))
    expect(d.fields).toHaveProperty('reviewDays')
  })
})

describe('régua', () => {
  const regua = (muda: Record<string, string> = {}): FormData => {
    const c: Record<string, string> = { version: '0' }
    for (const s of DEFAULT_REMINDER_STEPS) {
      c[`enabled.${s.step}`] = 'on'
      if (s.days !== null) c[`days.${s.step}`] = String(s.days)
      c[`text.${s.step}`] = s.text
    }
    return form({ ...c, ...muda })
  }

  test('salva as etapas', async () => {
    const r = await salvarRegua(ini, regua({ 'text.PAID': 'Obrigado, {nome}!', 'days.BEFORE': '4' }))
    expect(r.ok).toBe(true)
    const v = await getBillingSettings(ator())
    expect(v.reminderSteps.find((s) => s.step === 'PAID')?.text).toBe('Obrigado, {nome}!')
    expect(v.reminderSteps.find((s) => s.step === 'BEFORE')?.days).toBe(4)
  })

  test('variável desconhecida: erro no campo do texto daquela etapa', async () => {
    const r = await salvarRegua(ini, regua({ 'text.OVERDUE_1': 'Oi {xpto}' }))
    expect(r.ok).toBe(false)
    expect(r.fields['text.OVERDUE_1']).toMatch(/xpto/)
  })

  test('dias fora de ordem: erro geral; dias fora da faixa: erro no campo', async () => {
    const geral = await salvarRegua(ini, regua({ 'days.OVERDUE_2': '1' }))
    expect(geral.ok).toBe(false)
    expect(Object.values(geral.fields).join(' ')).toMatch(/aumentar/)
    const campo = await salvarRegua(ini, regua({ 'days.BEFORE': '99' }))
    expect(campo.fields).toHaveProperty('days.BEFORE')
  })

  test('etapa desmarcada fica desligada', async () => {
    const fd = regua()
    fd.delete('enabled.OVERDUE_3')
    expect((await salvarRegua(ini, fd)).ok).toBe(true)
    expect((await getBillingSettings(ator())).reminderSteps.find((s) => s.step === 'OVERDUE_3')?.enabled).toBe(false)
  })
})

describe('limpar dados de teste', () => {
  test('confirmação errada: erro no campo e nada apagado', async () => {
    await conectarAsaas(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    const b = await makeBusiness()
    await prisma.billingCustomer.create({ data: { businessId: b.id, environment: 'SANDBOX', asaasCustomerId: 'cus_1', document: '12345678909', publicToken: `tok_${b.id}` } })
    const r = await limparSandbox(ini, form({ version: '1', confirmName: 'produção' }))
    expect(r.ok).toBe(false)
    expect(r.fields).toHaveProperty('confirmName')
    expect(await prisma.billingCustomer.count()).toBe(1)
  })

  test('digitando sandbox apaga os dados locais', async () => {
    await conectarAsaas(ini, form({ version: '0', environment: 'SANDBOX', apiKey: CHAVE }))
    const b = await makeBusiness()
    await prisma.billingCustomer.create({ data: { businessId: b.id, environment: 'SANDBOX', asaasCustomerId: 'cus_1', document: '12345678909', publicToken: `tok_${b.id}` } })
    const r = await limparSandbox(ini, form({ version: '1', confirmName: 'sandbox' }))
    expect(r.ok).toBe(true)
    expect(await prisma.billingCustomer.count()).toBe(0)
  })
})
