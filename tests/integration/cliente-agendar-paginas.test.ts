import { afterEach, describe, expect, test, vi } from 'vitest'
import { prisma } from '@/server/db/client'
import { resetDb } from '../setup/db'
import { makeService, makeServicePrice } from '../setup/factories'
import { AGORA, cenaPet, type CenaPet } from '../setup/cliente-agenda'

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
import ServicosLayout from '@/app/app/[slug]/(area)/servicos/layout'
import ServicosPage from '@/app/app/[slug]/(area)/servicos/page'
import { readStoreVisit } from '@/server/auth/guards'
import { prepararCascata } from '@/app/app/[slug]/(area)/agendar/preparar'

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

/** O `inicial` que a tela Serviços recebe, preparado pelo servidor a partir do endereço. */
async function inicialDe(sp: Record<string, string>): Promise<Inicial> {
  const visit = await readStoreVisit(c.slug)
  if (visit.kind !== 'customer') throw new Error('esperava cliente')
  return (await prepararCascata(visit, sp)).inicial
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

describe('/agendar', () => {
  test('é o endereço antigo: leva à tela Serviços com a pré-seleção', async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar)
    const ir = (sp: Record<string, string>) => redirecionou(AgendarPage({ params: Promise.resolve({ slug: c.slug }), searchParams: Promise.resolve(sp) }))
    expect(await ir({})).toBe(`/${c.slug}/servicos`)
    expect(await ir({ pet: c.thor.id, servicos: c.banho.id, outra: 'x' })).toBe(`/${c.slug}/servicos?pet=${c.thor.id}&servicos=${c.banho.id}`)
  })
})

describe('/servicos', () => {
  type PassosProps = { slug: string; pets: { id: string; bookable: boolean }[]; inicial: Inicial }
  const abrir = async (sp: Record<string, string> = {}) => {
    const pagina = (await ServicosPage({ params: Promise.resolve({ slug: c.slug }), searchParams: Promise.resolve(sp) })) as { props: { title: string; width?: string; children: [unknown, { props: PassosProps }] } }
    return { pagina, passos: pagina.props.children[1].props }
  }

  test('cliente: a tela Serviços, com os pets e o que o servidor preparou do endereço', async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar)
    const { pagina, passos } = await abrir()
    expect(pagina.props).toMatchObject({ title: 'Serviços', width: 'column' })
    expect(passos).toMatchObject({ slug: c.slug, inicial: { petId: c.thor.id, serviceIds: [] } })
    expect(passos.pets).toHaveLength(2)
    expect(passos.pets).toEqual(expect.arrayContaining([expect.objectContaining({ id: c.thor.id, bookable: true }), expect.objectContaining({ id: c.mel.id, bookable: false })]))
  })

  test('pré-seleção: serviço do pet vale; o que não é oferecido ao porte do pet cai com aviso', async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar)
    const soGato = await makeService(c.b.id, { name: 'Tosa felina' })
    await makeServicePrice(c.b.id, soGato.id, 'CAT')
    const { passos } = await abrir({ pet: c.thor.id, servicos: `${c.banho.id},${soGato.id}`, profissional: c.ana.id })
    expect(passos.inicial).toMatchObject({ petId: c.thor.id, serviceIds: [c.banho.id], aviso: 'Tosa felina não é oferecido para Thor.' })
  })

  test('dois pets: a pré-seleção de serviço espera o pet', async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar, { servesCats: true })
    const { passos } = await abrir({ servicos: c.banho.id })
    expect(passos.inicial).toMatchObject({ petId: null, serviceIds: [], pedidos: [{ id: c.banho.id, name: 'Banho' }] })
  })

  test('pet shop sem nenhum pet leva ao quiz e volta para Serviços', async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar)
    await prisma.pet.deleteMany({ where: { customerId: c.cliente.id } })
    expect(await redirecionou(abrir())).toBe(`/${c.slug}/boas-vindas?volta=${encodeURIComponent(`/${c.slug}/servicos`)}`)
  })

  test('quem não é cliente vai para os serviços da página pública (o link de banner do painel)', async () => {
    jar.clear()
    await resetDb()
    vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
    c = await cenaPet(jar)
    jar.clear()
    expect(await redirecionou(ServicosLayout({ params: Promise.resolve({ slug: c.slug }), children: null }))).toBe(`/${c.slug}#servicos`)
  })
})
