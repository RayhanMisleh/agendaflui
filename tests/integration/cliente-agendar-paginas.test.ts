import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { prisma } from '@/server/db/client'
import { bookAppointment, cancelAppointment } from '@/server/domain/scheduling/appointments'
import { resetDb } from '../setup/db'
import { makeCtx, makeService, makeServicePrice } from '../setup/factories'
import { AGORA, as14h, cenaPet, type CenaPet } from '../setup/cliente-agenda'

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
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/server/auth/request-info', () => ({ requestInfo: async () => ({ ip: '203.0.113.7', userAgent: 'teste' }) }))

import AgendarPage from '@/app/app/[slug]/(area)/agendar/page'
import FeitoPage from '@/app/app/[slug]/(area)/agendar/feito/[id]/page'

type Props<T> = { props: T }
type Inicial = { petId: string | null; serviceIds: string[]; pedidos?: { id: string; name: string }[]; aviso?: string | null }

let c: CenaPet
afterEach(() => vi.useRealTimers())

async function redirecionou(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    if (e instanceof Error && 'to' in e && typeof e.to === 'string') return e.to
    throw e
  }
  throw new Error('esperava redirect')
}

/** O `inicial` que a página passa ao fluxo (a página é `<ClientePagina><AgendarFluxo inicial=… /></ClientePagina>`). */
async function inicialDe(sp: Record<string, string>): Promise<Inicial> {
  const el = (await AgendarPage({ params: Promise.resolve({ slug: c.slug }), searchParams: Promise.resolve(sp) })) as ReactElement<{ children: ReactElement<{ inicial: Inicial }> }>
  return (el as Props<{ children: Props<{ inicial: Inicial }> }>).props.children.props.inicial
}

describe('Agendar começando pelo serviço', () => {
  test('um pet agendável (a gata não conta): o serviço já vem marcado, sem aviso', async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar)
    expect(await inicialDe({ servicos: c.banho.id })).toMatchObject({ petId: c.thor.id, serviceIds: [c.banho.id], pedidos: [], aviso: null })
  })

  test('um pet: serviço que não é feito para ele cai com aviso; do Clube, para quem não é, também', async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar)
    const soGato = await makeService(c.b.id, { name: 'Tosa felina' })
    await makeServicePrice(c.b.id, soGato.id, 'CAT')
    const spa = await makeService(c.b.id, { name: 'Spa', clubOnly: true })
    expect(await inicialDe({ servicos: `${soGato.id},${c.banho.id}` })).toMatchObject({ petId: c.thor.id, serviceIds: [c.banho.id], aviso: 'Tosa felina não é oferecido para Thor.' })
    expect(await inicialDe({ servicos: spa.id })).toMatchObject({ serviceIds: [], aviso: 'Spa é só para quem é do Clube.' })
    await prisma.customer.update({ where: { id: c.cliente.id }, data: { isClubMember: true } })
    expect(await inicialDe({ servicos: spa.id })).toMatchObject({ serviceIds: [spa.id], aviso: null })
  })

  test('dois pets agendáveis: abre sem pet, com o serviço guardado para depois (só os do catálogo)', async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar, { servesCats: true })
    const r = await inicialDe({ servicos: `${c.banho.id},00000000-0000-4000-8000-000000000000` })
    expect(r).toMatchObject({ petId: null, serviceIds: [], pedidos: [{ id: c.banho.id, name: 'Banho' }], aviso: null })
    // com o pet na URL, vale o filtro do servidor
    expect(await inicialDe({ pet: c.mel.id, servicos: c.banho.id })).toMatchObject({ petId: c.mel.id, serviceIds: [c.banho.id], pedidos: [] })
  })
})

describe('tela de sucesso', () => {
  beforeEach(async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar)
  })

  const marcar = async () => {
    const dono = await makeCtx(c.b, { now: AGORA })
    return bookAppointment(dono, { customerId: c.cliente.id, petId: c.thor.id, professionalId: c.ana.id, serviceIds: [c.banho.id], startsAt: as14h })
  }
  const abrir = (id: string, sp: Record<string, string> = {}) => FeitoPage({ params: Promise.resolve({ slug: c.slug, id }), searchParams: Promise.resolve(sp) })

  test('horário cancelado não é comemorado: vai ao detalhe', async () => {
    const a = await marcar()
    await cancelAppointment(await makeCtx(c.b, { now: AGORA }), a.id, {})
    expect(await redirecionou(abrir(a.id))).toBe(`/${c.slug}/horarios/${a.id}`)
  })

  test('remarcado: a volta da Google Agenda mantém o remarcado=1', async () => {
    const a = await marcar()
    type Sucesso = { d: { remarcado: boolean }; agenda: Props<{ volta: string }> }
    const el = (await abrir(a.id, { remarcado: '1' })) as unknown as Props<{ children: Props<Sucesso> }>
    expect(el.props.children.props.d.remarcado).toBe(true)
    expect(el.props.children.props.agenda.props.volta).toBe(`/${c.slug}/agendar/feito/${a.id}?remarcado=1`)
    const sem = (await abrir(a.id)) as unknown as Props<{ children: Props<Sucesso> }>
    expect(sem.props.children.props.agenda.props.volta).toBe(`/${c.slug}/agendar/feito/${a.id}`)
  })
})
