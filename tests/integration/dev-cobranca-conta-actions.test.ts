import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { prisma } from '@/server/db/client'
import { setIntegrationsForTests } from '@/server/integrations'
import type { FakeAsaas } from '@/server/integrations/fakes'
import { resetDb } from '../setup/db'
import { cenaCobranca, conectarAsaasFalso } from '../setup/billing'
import type { CenaCobranca } from '../setup/billing'
import { makeBusiness, makePlan, makePlatformAdmin } from '../setup/factories'
import type { FormState } from '@/app/_lib/form-state'

const guards = vi.hoisted(() => ({ requirePlatformAdmin: vi.fn() }))
vi.mock('@/server/auth/guards', () => guards)
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }))
vi.mock('next/cache', () => cache)

import {
  alterarMes,
  anexarPlano,
  alterarValor,
  ativarMensalidade,
  cancelarMensalidade,
  cancelarMes,
  desfazerDinheiro,
  estornarMes,
  mudarTeste,
  receberEmDinheiro,
  restaurarMes,
} from '@/app/dev/(app)/contas/[id]/cobranca/actions'
import { suspenderConta } from '@/app/dev/(app)/contas/[id]/actions'
import { MSG_CONFLITO } from '@/app/dev/(app)/contas/[id]/forms'

const CPF = '12345678909'
const ini = { ok: false, message: null, fields: {}, values: {} } as FormState<Record<string, string>> as never

function form(campos: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(campos)) fd.set(k, v)
  return fd
}

let adminAtual: { adminId: string; name: string }
let planoId: string

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-07T15:00:00Z'))
  await resetDb()
  const admin = await makePlatformAdmin()
  adminAtual = { adminId: admin.id, name: admin.name }
  planoId = (await makePlan({ name: 'Pix' })).id
  guards.requirePlatformAdmin.mockResolvedValue({ kind: 'platform_admin', ...adminAtual })
})
afterEach(() => {
  vi.useRealTimers()
  guards.requirePlatformAdmin.mockReset()
  cache.revalidatePath.mockReset()
  setIntegrationsForTests(null)
})

describe('plano da conta', () => {
  test('anexar grava o plano, desativado é recusado e vazio solta', async () => {
    const b = await makeBusiness()
    const r = await anexarPlano(b.id, ini, form({ version: String(b.version), planId: planoId }))
    expect(r.ok).toBe(true)
    const depois = await prisma.business.findUniqueOrThrow({ where: { id: b.id } })
    expect(depois.billingPlanId).toBe(planoId)
    const off = await makePlan({ name: 'Antigo', active: false })
    const recusa = await anexarPlano(b.id, ini, form({ version: String(depois.version), planId: off.id }))
    expect(recusa.ok).toBe(false)
    expect(recusa.fields).toHaveProperty('planId')
    const solto = await anexarPlano(b.id, ini, form({ version: String(depois.version), planId: '' }))
    expect(solto.ok).toBe(true)
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).billingPlanId).toBeNull()
  })

  test('versão velha da conta é conflito', async () => {
    const b = await makeBusiness()
    const r = await anexarPlano(b.id, ini, form({ version: '99', planId: planoId }))
    expect(r.message).toBe(MSG_CONFLITO)
  })
})

describe('teste grátis', () => {
  test('dar, encerrar e retirar pela ação; erro do período marca o campo do formulário', async () => {
    const b = await makeBusiness()
    const ok = await mudarTeste(b.id, ini, form({ version: '1', trial: 'month', trialDate: '' }))
    expect(ok.message).toBe('Teste grátis salvo. A cobrança começa em 07/01/2027.')
    expect((await mudarTeste(b.id, ini, form({ version: '1', trial: 'end' }))).message).toBe(MSG_CONFLITO)
    expect((await mudarTeste(b.id, ini, form({ version: '2', trial: 'date', trialDate: '' }))).fields).toHaveProperty('trialDate')
    expect((await mudarTeste(b.id, ini, form({ version: '2', trial: 'end' }))).message).toBe('Teste grátis encerrado.')
    expect((await mudarTeste(b.id, ini, form({ version: '3', trial: 'none' }))).message).toBe('Teste grátis retirado.')
  })
})

describe('ativar', () => {
  let fake: FakeAsaas
  beforeEach(async () => {
    fake = await conectarAsaasFalso()
  })

  test('valor "149,90" vira 14990 centavos, a assinatura nasce ativa e a página revalida', async () => {
    const b = await makeBusiness({ document: CPF })
    const r = await ativarMensalidade(b.id, ini, form({ version: String(b.version), value: '149,90', dueDate: '2026-12-10', planId: planoId, planVersion: '1', document: '' }))
    expect(r.ok).toBe(true)
    const sub = await prisma.billingSubscription.findFirstOrThrow({ where: { businessId: b.id } })
    expect(sub).toMatchObject({ status: 'ACTIVE', valueCents: 14990, planId: planoId })
    expect(fake.calls.filter((c) => c.op === 'createSubscription')).toHaveLength(1)
    expect(cache.revalidatePath).toHaveBeenCalledWith('/dev/contas/[id]', 'layout')
  })

  test('sem documento na conta nem no formulário: erro no campo document e nada criado', async () => {
    const b = await makeBusiness()
    const r = await ativarMensalidade(b.id, ini, form({ version: String(b.version), value: '99,00', dueDate: '2026-12-10', planId: planoId, planVersion: '1', document: '' }))
    expect(r.ok).toBe(false)
    expect(r.fields).toHaveProperty('document')
    expect(await prisma.billingSubscription.count()).toBe(0)
    expect(fake.calls.filter((c) => c.op === 'createSubscription')).toHaveLength(0)
  })

  test('documento digitado é gravado na conta e a mensalidade ativa', async () => {
    const b = await makeBusiness()
    const r = await ativarMensalidade(b.id, ini, form({ version: String(b.version), value: '99,00', dueDate: '2026-12-10', planId: planoId, planVersion: '1', document: '123.456.789-09' }))
    expect(r.ok).toBe(true)
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).document).toBe(CPF)
  })

  test('versão velha da conta: conflito e nada criado no Asaas', async () => {
    const b = await makeBusiness()
    const r = await ativarMensalidade(b.id, ini, form({ version: '99', value: '99,00', dueDate: '2026-12-10', planId: planoId, planVersion: '1', document: CPF }))
    expect(r.ok).toBe(false)
    expect(r.message).toBe(MSG_CONFLITO)
    expect(fake.calls.filter((c) => c.op === 'createSubscription')).toHaveLength(0)
  })

  test('valor ilegível ou vencimento no passado: erro no campo certo', async () => {
    const b = await makeBusiness({ document: CPF })
    const valor = await ativarMensalidade(b.id, ini, form({ version: String(b.version), value: 'abc', dueDate: '2026-12-10', planId: planoId, planVersion: '1', document: '' }))
    expect(valor.fields).toHaveProperty('value')
    const data = await ativarMensalidade(b.id, ini, form({ version: String(b.version), value: '99,00', dueDate: '2026-12-01', planId: planoId, planVersion: '1', document: '' }))
    expect(data.fields).toHaveProperty('dueDate')
  })

  test('segunda ativação: avisa que já existe mensalidade', async () => {
    const b = await makeBusiness({ document: CPF })
    const campos = { version: String(b.version), value: '99,00', dueDate: '2026-12-10', planId: planoId, planVersion: '1', document: '' }
    expect((await ativarMensalidade(b.id, ini, form(campos))).ok).toBe(true)
    const outra = await ativarMensalidade(b.id, ini, form(campos))
    expect(outra.ok).toBe(false)
    expect(outra.message).toMatch(/já tem uma/i)
  })
})

describe('mensalidade e meses', () => {
  let c: CenaCobranca
  beforeEach(async () => {
    c = await cenaCobranca()
  })
  const mes = () => prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })
  const sub = () => prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
  const chamadas = (op: string) => c.fake.calls.filter((x) => x.op === op)

  test('alterarMes com versão velha devolve MSG_CONFLITO e não chama o Asaas', async () => {
    const antes = c.fake.calls.length
    const r = await alterarMes(c.business.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version + 5), dueDate: '2026-12-10', value: '120,00' }))
    expect(r.ok).toBe(false)
    expect(r.message).toBe(MSG_CONFLITO)
    expect(c.fake.calls).toHaveLength(antes)
  })

  test('alterarMes muda só o que mudou: valor em reais vira centavos e o vencimento igual não é reenviado', async () => {
    const r = await alterarMes(c.business.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version), dueDate: '2026-12-10', value: '120,50' }))
    expect(r.ok).toBe(true)
    expect(chamadas('updatePayment')[0]?.args).toMatchObject({ id: c.asaasPaymentId, valueCents: 12050 })
    expect(chamadas('updatePayment')[0]?.args).not.toHaveProperty('dueDate')
    expect((await mes()).valueCents).toBe(12050)
  })

  test('alterarMes com vencimento novo mostra o aviso de dia útil', async () => {
    const r = await alterarMes(c.business.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version), dueDate: '2026-12-12', value: '99,00' }))
    expect(r.ok).toBe(true)
    expect(r.message).toMatch(/Vencimento ajustado para segunda, 14\/12\/2026/)
  })

  test('mês de outra conta não é tocado', async () => {
    const outra = await makeBusiness()
    const antes = c.fake.calls.length
    const r = await receberEmDinheiro(outra.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version), paymentDate: '2026-12-07', value: '99,00' }))
    expect(r.ok).toBe(false)
    expect(c.fake.calls).toHaveLength(antes)
    expect((await mes()).status).toBe('PENDING')
  })

  test('receber em dinheiro e desfazer', async () => {
    const r = await receberEmDinheiro(c.business.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version), paymentDate: '2026-12-07', value: '99,00' }))
    expect(r.ok).toBe(true)
    expect(chamadas('receiveInCash')[0]?.args).toMatchObject({ paymentDate: '2026-12-07', valueCents: 9900 })
    expect((await mes()).status).toBe('RECEIVED_IN_CASH')
    const d = await desfazerDinheiro(c.business.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version) }))
    expect(d.ok).toBe(true)
    expect((await mes()).status).toBe('PENDING')
  })

  test('estornar mês em dinheiro é recusado com a mensagem do domínio', async () => {
    await receberEmDinheiro(c.business.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version), paymentDate: '2026-12-07', value: '99,00' }))
    const r = await estornarMes(c.business.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version) }))
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/desfaça o recebimento/i)
  })

  test('cancelar e restaurar um mês', async () => {
    expect((await cancelarMes(c.business.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version) }))).ok).toBe(true)
    expect((await mes()).status).toBe('CANCELED')
    expect((await restaurarMes(c.business.id, ini, form({ paymentId: c.paymentId, version: String((await mes()).version) }))).ok).toBe(true)
    expect((await mes()).status).not.toBe('CANCELED')
  })

  test('alterarValor com "valer para os meses em aberto"', async () => {
    const r = await alterarValor(c.business.id, ini, form({ version: String((await sub()).version), value: '109,90', applyToOpen: 'on' }))
    expect(r.ok).toBe(true)
    expect(chamadas('updateSubscription')[0]?.args).toMatchObject({ valueCents: 10990, updatePendingPayments: true })
    expect((await sub()).valueCents).toBe(10990)
  })

  test('alterarValor ilegível: erro no campo value', async () => {
    const r = await alterarValor(c.business.id, ini, form({ version: String((await sub()).version), value: '' }))
    expect(r.ok).toBe(false)
    expect(r.fields).toHaveProperty('value')
  })

  test('cancelar a mensalidade', async () => {
    const r = await cancelarMensalidade(c.business.id, ini, form({ version: String((await sub()).version) }))
    expect(r.ok).toBe(true)
    expect((await sub()).status).toBe('CANCELED')
  })
})

describe('suspender com motivo', () => {
  test('o motivo vai para a auditoria; sem motivo nada é gravado; texto longo é recusado no campo', async () => {
    const a = await makeBusiness({ name: 'Loja A' })
    const longo = await suspenderConta(a.id, ini, form({ confirmName: 'Loja A', motivoTipo: 'outro', motivoTexto: 'x'.repeat(201) }))
    expect(longo.ok).toBe(false)
    expect(longo.fields).toHaveProperty('motivoTexto')
    const r = await suspenderConta(a.id, ini, form({ confirmName: 'Loja A', motivoTipo: 'atraso', motivoTexto: 'Dois meses sem pagar' }))
    expect(r.ok).toBe(true)
    const log = await prisma.auditLog.findFirstOrThrow({ where: { businessId: a.id, action: 'business.status_changed' } })
    expect(log.metadata).toMatchObject({ from: 'ACTIVE', to: 'SUSPENDED', motivo: { tipo: 'atraso', texto: 'Dois meses sem pagar' } })
    const b = await makeBusiness({ name: 'Loja B' })
    await suspenderConta(b.id, ini, form({ confirmName: 'Loja B' }))
    const logB = await prisma.auditLog.findFirstOrThrow({ where: { businessId: b.id, action: 'business.status_changed' } })
    expect(logB.metadata).not.toHaveProperty('motivo')
  })
})
