import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { POST } from '@/app/app/webhooks/asaas/route'
import { prisma } from '@/server/db/client'
import { setIntegrationsForTests } from '@/server/integrations'
import { resetDb } from '../setup/db'
import { cenaCobranca, TOKEN_WEBHOOK, type CenaCobranca } from '../setup/billing'

const adiados = vi.hoisted(() => ({ lista: [] as Promise<unknown>[] }))
vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (fn: () => unknown) => {
    adiados.lista.push(Promise.resolve().then(fn))
  },
}))

let c: CenaCobranca

beforeEach(async () => {
  await resetDb()
  adiados.lista = []
  c = await cenaCobranca()
})
afterEach(() => {
  vi.restoreAllMocks()
  setIntegrationsForTests(null)
})

function chamar(o: { token?: string | null; body?: string } = {}): Promise<Response> {
  const headers = new Headers({ 'content-type': 'application/json' })
  const token = o.token === undefined ? TOKEN_WEBHOOK : o.token
  if (token !== null) headers.set('asaas-access-token', token)
  const body = o.body ?? JSON.stringify({ id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: c.asaasPaymentId } })
  return POST(new Request('http://app.localhost:3000/webhooks/asaas', { method: 'POST', headers, body }))
}
const eventos = () => prisma.billingEvent.count()

describe('POST /webhooks/asaas', () => {
  test('sem o cabeçalho: 401 e nada gravado', async () => {
    const r = await chamar({ token: null })
    expect(r.status).toBe(401)
    expect(await eventos()).toBe(0)
  })

  test('cabeçalho errado: 401 e nada gravado', async () => {
    expect((await chamar({ token: 'outro-token' })).status).toBe(401)
    expect(await eventos()).toBe(0)
  })

  test('integração desconectada: 200 e nada gravado', async () => {
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'DISCONNECTED' } })
    const r = await chamar()
    expect(r.status).toBe(200)
    expect(await eventos()).toBe(0)
  })

  test('JSON inválido ou sem event: 200 e nada gravado', async () => {
    expect((await chamar({ body: '{{{não é json' })).status).toBe(200)
    expect((await chamar({ body: JSON.stringify({ id: 'evt_9' }) })).status).toBe(200)
    expect(await eventos()).toBe(0)
  })

  test('válido: 200 sem corpo, evento gravado e aplicado depois da resposta', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED', paidDate: '2026-12-07' })
    const r = await chamar()
    expect(r.status).toBe(200)
    expect(await r.text()).toBe('')
    expect(r.headers.get('cache-control')).toBe('no-store')
    await Promise.all(adiados.lista)
    expect(await eventos()).toBe(1)
    const ev = await prisma.billingEvent.findFirstOrThrow()
    expect(ev.processedAt).not.toBeNull()
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: c.paymentId } })).status).toBe('RECEIVED')
  })

  test('reentrega do mesmo evento: continua uma linha e responde 200', async () => {
    await chamar()
    expect((await chamar()).status).toBe(200)
    await Promise.all(adiados.lista)
    expect(await eventos()).toBe(1)
  })

  test('falha do processamento não muda a resposta: o evento fica gravado para o agendador', async () => {
    c.fake.failNext('getPayment', new (await import('@/server/integrations')).IntegrationError('unavailable', 'fora'))
    expect((await chamar()).status).toBe(200)
    await Promise.all(adiados.lista)
    const ev = await prisma.billingEvent.findFirstOrThrow()
    expect(ev.processedAt).toBeNull()
    expect(ev.attempts).toBe(1)
  })

  test('banco falhando ao gravar: 500', async () => {
    vi.spyOn(prisma.billingEvent, 'create').mockRejectedValue(new Error('banco fora'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const r = await chamar()
    expect(r.status).toBe(500)
    expect(await r.text()).toBe('')
  })
})
