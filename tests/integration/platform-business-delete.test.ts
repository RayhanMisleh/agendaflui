import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

// O disco da conta: a demo grava as imagens por `getStorage()`, que aqui aponta para uma pasta temporária.
const disco = vi.hoisted(() => ({ storage: null as import('@/server/storage/storage').Storage | null }))
vi.mock('@/server/storage/storage', async (original) => {
  const real = await original<typeof import('@/server/storage/storage')>()
  return { ...real, getStorage: () => disco.storage ?? real.getStorage() }
})
const guards = vi.hoisted(() => ({ requirePlatformAdmin: vi.fn() }))
vi.mock('@/server/auth/guards', () => guards)
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const navegacao = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`)
  }),
}))
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), redirect: navegacao.redirect }))

import { criarDemo } from '../../scripts/demo-create'
import { DEMO_DONO, DEMO_GERENTE, DEMO_SLUG, demoEmail } from '../../scripts/demo-data'
import { apagarConta } from '@/app/dev/(app)/contas/[id]/actions'
import type { FormState } from '@/app/_lib/form-state'
import { setAfterScheduler } from '@/server/after'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { deleteBusiness, setBusinessStatus } from '@/server/domain/platform/businesses'
import { fakeGoogleAuthority } from '@/server/integrations/fakes'
import { saveImage } from '@/server/storage/images'
import { localToDbDate } from '@/server/time'
import { resetDb } from '../setup/db'
import { domainError } from '../setup/expect'
import { makeBusiness, makeCalendarConnection, makeCustomer, makeMembership, makePlatformAdmin, makeUser } from '../setup/factories'
import { png } from '../setup/store'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

/** Terça-feira 24/11/2026, 12:00 em São Paulo (a mesma data do teste da demo). */
const AGORA = new Date('2026-11-24T15:00:00Z')
const MUITO = 600_000
const google = fakeGoogleAuthority()

let dir: string
const tarefas: (() => Promise<void>)[] = []
const depois = async (): Promise<void> => {
  for (const t of tarefas.splice(0)) await t()
}

beforeAll(async () => {
  const { createLocalDiskStorage } = await import('@/server/storage/local-disk')
  dir = await mkdtemp(join(tmpdir(), 'agendaflui-apagar-'))
  disco.storage = createLocalDiskStorage(dir)
  setAfterScheduler((t) => {
    tarefas.push(t)
  })
})
afterAll(async () => {
  setAfterScheduler(undefined)
  await rm(dir, { recursive: true, force: true })
})

const existe = (caminho: string) => stat(join(dir, caminho)).then(() => true, () => false)

/** Linhas com `business_id` desta conta em cada tabela que tem a coluna (contas, pets, loja, cobrança, uploads...). */
async function linhasPorTabela(businessId: string): Promise<Record<string, number>> {
  const tabelas = await prisma.$queryRaw<{ table_name: string }[]>`
    select table_name from information_schema.columns where table_schema = 'public' and column_name = 'business_id' order by table_name`
  const contagem: Record<string, number> = {}
  for (const { table_name: t } of tabelas) {
    const [r] = await prisma.$queryRawUnsafe<{ n: number }[]>(`select count(*)::int as n from "${t}" where business_id = $1::uuid`, businessId)
    contagem[t] = r?.n ?? 0
  }
  return contagem
}

async function arquivar(actor: PlatformAdminActor, id: string, nome: string): Promise<void> {
  await setBusinessStatus(actor, id, 'ARCHIVED', { confirmName: nome }, AGORA)
}

describe('conta cheia (a demo)', () => {
  let actor: PlatformAdminActor
  let businessId: string
  let nome: string
  let antes: Record<string, number>
  let caminhos: string[]
  let pessoasDaDemo: string[]
  let outraLojaId: string
  const ids = { teste: '', dono: '', gerente: '', avatarPath: '' }

  beforeAll(async () => {
    await resetDb()
    google.reset()
    const admin = await makePlatformAdmin()
    actor = { kind: 'platform_admin', adminId: admin.id, name: admin.name }
    await criarDemo(prisma, { now: AGORA })
    const conta = await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })
    businessId = conta.id
    nome = conta.name

    // O que a demo não cria: endereço, foto de pet, sessão e códigos.
    const cliente = await prisma.customer.findFirstOrThrow({ where: { businessId, userId: { not: null } }, orderBy: { createdAt: 'asc' } })
    await prisma.address.create({
      data: { businessId, customerId: cliente.id, recipientName: cliente.name, postalCode: '01001000', street: 'Praça da Sé', number: '1', district: 'Sé', city: 'São Paulo', state: 'SP', isDefault: true },
    })
    const pet = await prisma.pet.findFirstOrThrow({ where: { businessId } })
    const foto = await saveImage({ businessId, data: Buffer.from((await png(300, 300)).bytes), purpose: 'avatar', createdBy: { type: 'SYSTEM', id: null } })
    await prisma.pet.update({ where: { id: pet.id }, data: { photoUploadId: foto.id } })
    await prisma.emailCode.create({
      data: { purpose: 'SIGNUP', subject: businessId, email: 'novo@exemplo.test', codeHash: 'h', expiresAt: new Date(AGORA.getTime() + 600_000) },
    })

    // Mensalidade já cancelada, com um mês pago: só vai para o resumo da auditoria.
    const assinatura = await prisma.billingSubscription.create({
      data: { businessId, status: 'CANCELED', valueCents: 9900, firstDueDate: localToDbDate('2026-11-10'), method: 'PIX' },
    })
    await prisma.billingPayment.create({
      data: { businessId, subscriptionId: assinatura.id, asaasPaymentId: 'pay_demo_1', dueDate: localToDbDate('2026-11-10'), originalDueDate: localToDbDate('2026-11-10'), valueCents: 9900, status: 'RECEIVED', paidAt: AGORA },
    })

    // Pessoas: o cliente de teste também é cliente de outra loja (fica); o dono tem o e-mail de um admin (fica); o gerente só
    // está na demo e tem foto, Google Agenda e código de troca de e-mail (some, com tudo isso).
    ids.teste = (await prisma.user.findUniqueOrThrow({ where: { email: demoEmail('camila.duarte') } })).id
    ids.dono = (await prisma.user.findUniqueOrThrow({ where: { email: DEMO_DONO.email } })).id
    ids.gerente = (await prisma.user.findUniqueOrThrow({ where: { email: DEMO_GERENTE.email } })).id
    const outra = await makeBusiness({ name: 'Outra Loja' })
    outraLojaId = outra.id
    await makeCustomer(outra.id, { userId: ids.teste })
    await makePlatformAdmin({ email: DEMO_DONO.email })
    const avatar = await saveImage({ businessId: null, data: Buffer.from((await png(300, 300)).bytes), purpose: 'avatar', createdBy: { type: 'SYSTEM', id: null } })
    ids.avatarPath = avatar.path
    await prisma.user.update({ where: { id: ids.gerente }, data: { avatarUploadId: avatar.id } })
    await makeCalendarConnection(ids.gerente, { googleSub: 'g-gerente' })
    await prisma.emailCode.create({
      data: { purpose: 'EMAIL_CHANGE', subject: ids.gerente, email: 'gerente.novo@exemplo.test', codeHash: 'h', expiresAt: new Date(AGORA.getTime() + 600_000) },
    })
    await prisma.session.create({ data: { tokenHash: 'sessao-cliente-teste', userId: ids.teste, customerBusinessId: businessId, expiresAt: new Date(AGORA.getTime() + 86_400_000) } })

    await arquivar(actor, businessId, nome)
    antes = await linhasPorTabela(businessId)
    caminhos = (await prisma.upload.findMany({ where: { businessId }, select: { path: true } })).map((u) => u.path)
    const vinculos = await prisma.membership.findMany({ where: { businessId }, select: { userId: true } })
    const clientes = await prisma.customer.findMany({ where: { businessId, userId: { not: null } }, select: { userId: true } })
    pessoasDaDemo = [...new Set([...vinculos.map((v) => v.userId), ...clientes.flatMap((c) => (c.userId ? [c.userId] : []))])]
  }, MUITO)

  test('a conta estava cheia antes de apagar', () => {
    for (const t of [
      'memberships', 'customers', 'pets', 'professionals', 'services', 'service_prices', 'professional_services', 'working_hours',
      'appointments', 'appointment_items', 'loyalty_transactions', 'prizes', 'prize_redemptions', 'banners', 'store_settings',
      'product_categories', 'products', 'product_images', 'addresses', 'orders', 'order_items', 'payments', 'uploads',
      'billing_subscriptions', 'billing_payments', 'audit_logs',
    ]) {
      expect(antes[t], t).toBeGreaterThan(0)
    }
    expect(caminhos.length).toBeGreaterThan(5)
    expect(pessoasDaDemo.length).toBeGreaterThan(10)
  })

  test('apaga tudo da conta, os arquivos e as pessoas que só estavam nela', async () => {
    const r = await deleteBusiness(actor, businessId, { confirmName: nome })
    expect(r).toEqual({ peopleDeleted: pessoasDaDemo.length - 2, peopleKept: 2, filesRemoved: true })

    // Nenhuma linha com o id da conta sobra (as de auditoria ficam, com a conta nula).
    expect(await prisma.business.findUnique({ where: { id: businessId } })).toBeNull()
    const depoisDe = await linhasPorTabela(businessId)
    expect(Object.entries(depoisDe).filter(([, n]) => n > 0)).toEqual([])
    expect(await prisma.emailCode.count({ where: { subject: businessId } })).toBe(0)

    // Arquivos: cada um e a pasta da conta.
    for (const c of caminhos) expect(await existe(c), c).toBe(false)
    expect(await existe(businessId)).toBe(false)

    // Pessoas: só ficam a que é cliente de outra loja e a que tem o e-mail de um admin.
    const restantes = await prisma.user.findMany({ where: { id: { in: pessoasDaDemo } }, select: { id: true } })
    expect(restantes.map((u) => u.id).sort()).toEqual([ids.teste, ids.dono].sort())
    expect(await prisma.customer.count({ where: { businessId: outraLojaId, userId: ids.teste } })).toBe(1)
    const sessao = await prisma.session.findUniqueOrThrow({ where: { tokenHash: 'sessao-cliente-teste' } })
    expect(sessao.customerBusinessId).toBeNull()

    // O gerente some com a foto, a agenda (revogada no Google depois da resposta) e o código de troca de e-mail.
    expect(await existe(ids.avatarPath)).toBe(false)
    expect(await prisma.upload.count({ where: { path: ids.avatarPath } })).toBe(0)
    expect(await prisma.calendarConnection.count({ where: { userId: ids.gerente } })).toBe(0)
    expect(await prisma.emailCode.count({ where: { subject: ids.gerente } })).toBe(0)
    expect(google.calls).toEqual([])
    await depois()
    expect(google.calls).toEqual([{ op: 'revoke', sub: 'g-gerente' }])

    // A auditoria da exclusão guarda quem era a conta e o resumo.
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'business.deleted', targetId: businessId } })
    expect(log).toMatchObject({ businessId: null, actorType: 'PLATFORM_ADMIN', actorId: actor.adminId, targetType: 'business' })
    expect(log.metadata).toMatchObject({
      businessId,
      name: nome,
      slug: DEMO_SLUG,
      resumo: {
        clientes: antes['customers'],
        agendamentos: antes['appointments'],
        pedidos: antes['orders'],
        mesesPagos: 1,
        mesesPagosCents: 9900,
        pessoasLigadas: pessoasDaDemo.length,
      },
    })
    // A outra loja não perdeu nada.
    expect(await prisma.business.count({ where: { id: outraLojaId } })).toBe(1)
    expect(await readdir(dir)).not.toContain(businessId)

    // A auditoria de criação da demo sobrevive à exclusão: o roteiro da loja demo não a ressuscita.
    expect((await criarDemo(prisma, { now: AGORA })).ignorada).toBe('apagada')
    expect(await prisma.business.count({ where: { slug: DEMO_SLUG } })).toBe(0)
  })
})

describe('bloqueios', () => {
  let actor: PlatformAdminActor
  beforeEach(async () => {
    await resetDb()
    const admin = await makePlatformAdmin()
    actor = { kind: 'platform_admin', adminId: admin.id, name: admin.name }
  })

  const arquivada = () => makeBusiness({ name: 'Loja Velha', status: 'ARCHIVED' })

  test('conta que não está arquivada → conflito, nada muda', async () => {
    for (const status of ['ACTIVE', 'SUSPENDED'] as const) {
      const b = await makeBusiness({ name: `Loja ${status}`, status })
      const e = await domainError(deleteBusiness(actor, b.id, { confirmName: b.name }))
      expect(e).toMatchObject({ code: 'conflict', message: expect.stringMatching(/arquivada/) })
      expect(await prisma.business.count({ where: { id: b.id } })).toBe(1)
    }
    expect(await prisma.auditLog.count({ where: { action: 'business.deleted' } })).toBe(0)
  })

  test('nome errado → validação no campo confirmName', async () => {
    const b = await arquivada()
    const e = await domainError(deleteBusiness(actor, b.id, { confirmName: 'loja velha' }))
    expect(e).toMatchObject({ code: 'validation' })
    expect(e.fields).toHaveProperty('confirmName')
    expect(await prisma.business.count({ where: { id: b.id } })).toBe(1)
  })

  test('mensalidade aberta (CREATING, ACTIVE, CANCEL_FAILED) → conflito', async () => {
    const b = await arquivada()
    const assinatura = await prisma.billingSubscription.create({
      data: { businessId: b.id, status: 'ACTIVE', valueCents: 9900, firstDueDate: localToDbDate('2026-12-10'), method: 'PIX' },
    })
    for (const status of ['CREATING', 'ACTIVE', 'CANCEL_FAILED'] as const) {
      await prisma.billingSubscription.update({ where: { id: assinatura.id }, data: { status } })
      const e = await domainError(deleteBusiness(actor, b.id, { confirmName: b.name }))
      expect(e).toMatchObject({ code: 'conflict', reason: 'billing_invalid_state', message: expect.stringMatching(/mensalidade aberta/) })
    }
    await prisma.billingSubscription.update({ where: { id: assinatura.id }, data: { status: 'CANCELED' } })
    await expect(deleteBusiness(actor, b.id, { confirmName: b.name })).resolves.toMatchObject({ peopleDeleted: 0 })
  })

  test('pedido aguardando pagamento (com ou sem pagamento registrado) → conflito; vencido, a conta pode ir', async () => {
    const b = await arquivada()
    const cliente = await makeCustomer(b.id)
    const pedido = await prisma.order.create({
      data: { businessId: b.id, number: 1001, customerId: cliente.id, deliveryMethod: 'PICKUP', itemsCents: 1000, totalCents: 1000, expiresAt: new Date(AGORA.getTime() + 3_600_000) },
    })
    // Sem linha de pagamento ainda: o link do Mercado Pago já vale, então trava.
    expect(await domainError(deleteBusiness(actor, b.id, { confirmName: b.name }))).toMatchObject({ code: 'conflict', message: expect.stringMatching(/aguardando pagamento/) })
    await prisma.payment.create({
      data: { businessId: b.id, orderId: pedido.id, providerPaymentId: 'mp-1', status: 'REJECTED', amountCents: 1000, currency: 'BRL', lastSyncedAt: AGORA },
    })
    // Pagamento recusado não libera: o cliente ainda pode tentar de novo no mesmo pedido.
    expect(await domainError(deleteBusiness(actor, b.id, { confirmName: b.name }))).toMatchObject({ code: 'conflict' })
    await prisma.order.update({ where: { id: pedido.id }, data: { status: 'EXPIRED' } })
    await deleteBusiness(actor, b.id, { confirmName: b.name })
    expect(await prisma.business.count({ where: { id: b.id } })).toBe(0)
  })

  test('quem não é admin ativo não apaga', async () => {
    const b = await arquivada()
    const inativo = await makePlatformAdmin({ active: false })
    const e = await domainError(deleteBusiness({ kind: 'platform_admin', adminId: inativo.id, name: inativo.name }, b.id, { confirmName: b.name }))
    expect(e.code).toBe('forbidden')
    const naoAdmin = { kind: 'guest' } as unknown as PlatformAdminActor
    expect((await domainError(deleteBusiness(naoAdmin, b.id, { confirmName: b.name }))).code).toBe('forbidden')
    expect(await prisma.business.count({ where: { id: b.id } })).toBe(1)
  })

  test('conta que não existe → not_found', async () => {
    expect((await domainError(deleteBusiness(actor, '00000000-0000-4000-8000-000000000000', { confirmName: 'x' }))).code).toBe('not_found')
    expect((await domainError(deleteBusiness(actor, 'nao-e-uuid', { confirmName: 'x' }))).code).toBe('not_found')
  })

  test('pessoa com vínculo de equipe inativo em outra loja fica', async () => {
    const b = await arquivada()
    const outra = await makeBusiness({ name: 'Outra' })
    const pessoa = await makeUser()
    await makeMembership(b.id, pessoa.id, 'PROFESSIONAL')
    const antigo = await makeMembership(outra.id, (await makeUser()).id, 'OWNER')
    await prisma.membership.create({ data: { businessId: outra.id, userId: pessoa.id, role: 'PROFESSIONAL', active: false } })
    const r = await deleteBusiness(actor, b.id, { confirmName: b.name })
    expect(r).toMatchObject({ peopleDeleted: 0, peopleKept: 1 })
    expect(await prisma.user.count({ where: { id: pessoa.id } })).toBe(1)
    expect(await prisma.membership.count({ where: { id: antigo.id } })).toBe(1)
  })
})

describe('ação do painel dev', () => {
  const ini = { ok: false, message: null, fields: {}, values: {} } as FormState<Record<string, string>>
  const form = (campos: Record<string, string>): FormData => {
    const fd = new FormData()
    for (const [k, v] of Object.entries(campos)) fd.set(k, v)
    return fd
  }

  beforeEach(async () => {
    await resetDb()
    const admin = await makePlatformAdmin()
    guards.requirePlatformAdmin.mockResolvedValue({ kind: 'platform_admin', adminId: admin.id, name: admin.name })
    navegacao.redirect.mockClear()
  })

  test('apagar volta para a lista de contas com o aviso', async () => {
    const b = await makeBusiness({ name: 'Loja Velha', status: 'ARCHIVED' })
    await expect(apagarConta(b.id, ini, form({ confirmName: 'Loja Velha' }))).rejects.toThrow('REDIRECT /contas?apagada=1')
    expect(navegacao.redirect).toHaveBeenCalledWith('/contas?apagada=1')
    expect(await prisma.business.count({ where: { id: b.id } })).toBe(0)
  })

  test('recusa volta no estado do formulário, sem sair da página', async () => {
    const b = await makeBusiness({ name: 'Loja Ativa', status: 'ACTIVE' })
    const r = await apagarConta(b.id, ini, form({ confirmName: 'Loja Ativa' }))
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/arquivada/)
    expect(navegacao.redirect).not.toHaveBeenCalled()
    const errado = await apagarConta(b.id, ini, form({ confirmName: 'outra' }))
    expect(errado.fields).toHaveProperty('confirmName')
    expect(await prisma.business.count({ where: { id: b.id } })).toBe(1)
  })
})
