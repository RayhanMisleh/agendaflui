import { beforeEach, expect, test, vi } from 'vitest'
import { LIMITS } from '@/server/auth/rate-limit-db'
import { prisma } from '@/server/db/client'
import { resetDb } from '../setup/db'

const cabecalhos = vi.hoisted(() => ({ ip: '203.0.113.7' as string | null }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(cabecalhos.ip === null ? {} : { 'x-forwarded-for': cabecalhos.ip }),
}))
vi.mock('@/server/env', async (orig) => {
  const real = await orig<typeof import('@/server/env')>()
  return { ...real, env: new Proxy(real.env, { get: (t, k) => (k === 'TRUSTED_PROXY_HOPS' ? 1 : Reflect.get(t, k)) }) }
})

import { dentroDoLimite } from '@/app/app/pagar/[token]/limite'

const NOW = new Date('2026-12-07T15:00:00Z')
const tokenDe = (i: number): string => i.toString(16).padStart(32, '0')

beforeEach(async () => {
  await resetDb()
  cabecalhos.ip = '203.0.113.7'
})

test('IP acima do limite não cria linhas novas por token', async () => {
  for (let i = 0; i < LIMITS.paymentPage.limit; i++) expect(await dentroDoLimite(tokenDe(i), NOW)).toBe(true)
  const antes = await prisma.rateLimitBucket.count()
  for (let i = 100; i < 120; i++) expect(await dentroDoLimite(tokenDe(i), NOW)).toBe(false)
  expect(await prisma.rateLimitBucket.count()).toBe(antes)
})

test('conferência: o IP usa o limite folgado da página, o token 1 a cada 20 s', async () => {
  for (let i = 0; i < 5; i++) expect(await dentroDoLimite(tokenDe(i), NOW, LIMITS.paymentCheck, 'pagar-check', LIMITS.paymentPage)).toBe(true)
  expect(await dentroDoLimite(tokenDe(0), NOW, LIMITS.paymentCheck, 'pagar-check', LIMITS.paymentPage)).toBe(false)
})
