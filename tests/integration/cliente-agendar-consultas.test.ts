import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { prisma } from '@/server/db/client'
import { resetDb } from '../setup/db'
import { makeCustomer, makePet } from '../setup/factories'
import { AGORA, SEGUNDA, cenaPet, type CenaPet } from '../setup/cliente-agenda'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }),
  headers: async () => new Headers(),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${to}`), { to })
  },
  notFound: (): never => {
    throw new Error('NEXT_NOT_FOUND')
  },
  unstable_rethrow: (e: unknown): void => {
    if (e instanceof Error && e.message.startsWith('NEXT_')) throw e
  },
}))
vi.mock('@/server/auth/request-info', () => ({ requestInfo: async () => ({ ip: '203.0.113.7', userAgent: 'teste' }) }))

import { profissionaisPara, semanasLivres, servicosDoPet } from '@/app/app/[slug]/(area)/agendar/consultas'

let c: CenaPet
beforeEach(async () => {
  jar.clear()
  await resetDb()
  vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
  c = await cenaPet(jar)
})
afterEach(() => vi.useRealTimers())

const escopo = () => ({ serviceIds: [c.banho.id], petId: c.thor.id, professionalId: null, rescheduling: null })

describe('consultas do Agendar', () => {
  test('servicosDoPet traz o preço e o tempo do porte do pet', async () => {
    const r = await servicosDoPet(c.slug, c.thor.id)
    expect(r).toMatchObject({ ok: true, servicos: [{ id: c.banho.id, name: 'Banho', priceCents: 6500, durationMin: 60, durationLabel: '1 h', clubOnly: false, locked: false }] })
  })

  test('servicosDoPet de pet de outro cliente → ok false "Pet não encontrado."', async () => {
    const outro = await makeCustomer(c.b.id)
    const alheio = await makePet(c.b.id, outro.id, { name: 'Alheio' })
    expect(await servicosDoPet(c.slug, alheio.id)).toMatchObject({ ok: false, message: 'Pet não encontrado.' })
  })

  test('gato com gatos desligados: nenhum serviço é oferecido', async () => {
    expect(await servicosDoPet(c.slug, c.mel.id)).toMatchObject({ ok: true, servicos: [] })
  })

  test('serviço do Clube aparece trancado para quem não é do Clube', async () => {
    await prisma.service.update({ where: { id: c.banho.id }, data: { clubOnly: true } })
    expect(await servicosDoPet(c.slug, c.thor.id)).toMatchObject({ ok: true, servicos: [{ clubOnly: true, locked: true }] })
    await prisma.customer.update({ where: { id: c.cliente.id }, data: { isClubMember: true } })
    expect(await servicosDoPet(c.slug, c.thor.id)).toMatchObject({ ok: true, servicos: [{ clubOnly: true, locked: false }] })
  })

  test('profissionaisPara lista só quem faz os serviços, sem dado interno', async () => {
    const r = await profissionaisPara(c.slug, [c.banho.id])
    expect(r).toEqual({ ok: true, profissionais: [{ id: c.ana.id, name: 'Ana', avatarUrl: null }] })
  })

  test('semanasLivres traz 4 semanas a partir de hoje, cada dia com os horários livres', async () => {
    const r = await semanasLivres(c.slug, { from: '2026-11-16', ...escopo() })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.dias).toHaveLength(28)
    expect(r.dias[0]?.date).toBe('2026-11-16')
    expect(r.dias.at(-1)?.date).toBe('2026-12-13')
    const segunda = r.dias.find((d) => d.date === SEGUNDA)
    expect(segunda?.horarios[0]).toEqual({ iso: '2026-11-23T12:00:00.000Z', label: '09:00' })
    expect(segunda?.horarios.length).toBeGreaterThan(10)
    expect(r.dias.find((d) => d.date === '2026-11-24')?.horarios).toEqual([])
    expect(r.dias.filter((d) => d.horarios.length > 0).map((d) => d.date).slice(0, 2)).toEqual(['2026-11-16', '2026-11-23'])
    expect(r.anterior).toBeNull()
    expect(r.proximo).toBe('2026-12-14')
  })

  test('semanasLivres não começa antes de hoje e diz de onde vêm as semanas anteriores', async () => {
    const passado = await semanasLivres(c.slug, { from: '2026-11-01', ...escopo() })
    expect(passado.ok && passado.dias[0]?.date).toBe('2026-11-16')
    const seguinte = await semanasLivres(c.slug, { from: '2026-12-01', ...escopo() })
    expect(seguinte).toMatchObject({ ok: true, anterior: '2026-11-16' })
  })

  test('semanasLivres corta em maxAdvanceDays e não oferece próximas semanas', async () => {
    await prisma.businessSettings.update({ where: { businessId: c.b.id }, data: { maxAdvanceDays: 10 } })
    const r = await semanasLivres(c.slug, { from: '2026-11-16', ...escopo() })
    expect(r).toMatchObject({ ok: true, proximo: null })
    if (r.ok) expect(r.dias.map((d) => d.date).at(-1)).toBe('2026-11-26')
    expect(await semanasLivres(c.slug, { from: '2026-11-27', ...escopo() })).toEqual({ ok: true, dias: [], anterior: '2026-11-16', proximo: null })
  })

  test('semanasLivres com rescheduling de outro cliente → ok false', async () => {
    const outro = await makeCustomer(c.b.id)
    const alheiaPet = await makePet(c.b.id, outro.id, { name: 'Zeca' })
    const { makeAppointment } = await import('../setup/factories')
    const a = await makeAppointment(c.b.id, { customerId: outro.id, professionalId: c.ana.id, serviceId: c.banho.id, petId: alheiaPet.id, startsAt: new Date('2026-11-23T14:00:00Z') })
    const r = await semanasLivres(c.slug, { from: SEGUNDA, serviceIds: [], petId: '', professionalId: null, rescheduling: a.id })
    expect(r.ok).toBe(false)
  })

  test('visitante sem sessão → ok false com o caminho para entrar de novo', async () => {
    jar.clear()
    expect(await servicosDoPet(c.slug, c.thor.id)).toEqual({ ok: false, message: 'Entre de novo para continuar.', reentrar: `/${c.slug}/entrar` })
  })

  test('61ª consulta de horários em 60 s → mensagem de muitas tentativas', async () => {
    for (let i = 0; i < 60; i++) expect((await semanasLivres(c.slug, { from: SEGUNDA, ...escopo() })).ok).toBe(true)
    const r = await semanasLivres(c.slug, { from: SEGUNDA, ...escopo() })
    expect(r).toMatchObject({ ok: false, message: 'Muitas tentativas seguidas. Espere um minuto e tente de novo.' })
  })
})
