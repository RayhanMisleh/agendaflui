import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { TenantContext } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { bookAppointment } from '@/server/domain/scheduling/appointments'
import { resetDb } from '../setup/db'
import { ctxWithRole, linkProfessionalUnits, makeBusiness, makeCustomer, makeCtx, makeProfessional, makeService, makeUnit, makeWorkingHours } from '../setup/factories'

const guards = vi.hoisted(() => ({ requireTenant: vi.fn() }))
vi.mock('@/server/auth/guards', () => guards)
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { ajustarAtendimento } from '@/app/app/painel/agenda/actions'
import { arquivarUnidade, consultarCepDaUnidade, criarUnidade, moverUnidade, restaurarUnidade, salvarUnidade } from '@/app/app/painel/configuracoes/actions'
import { salvarUnidadesDoProfissional } from '@/app/app/painel/equipe/actions'

const ini = { ok: false, message: null, fields: {}, values: {} } as never
const SEGUNDA_08H = new Date('2026-11-16T11:00:00Z')
const DEZ = new Date('2026-11-16T13:00:00Z')

function form(campos: Record<string, string | string[]>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(campos)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x)
  return fd
}

let businessId: string
let dono: TenantContext
let s: Awaited<ReturnType<typeof montar>>

async function montar() {
  const b = await makeBusiness()
  const banho = await makeService(b.id, { name: 'Banho', durationMin: 60, priceCents: 8000 })
  const ana = await makeProfessional(b.id, { name: 'Ana', serviceIds: [banho.id] })
  await makeWorkingHours(b.id, ana.id, 'MONDAY', [{ startMin: 540, endMin: 720 }])
  const moema = await makeUnit(b.id, { name: 'Moema', displayOrder: 1 })
  const batel = await makeUnit(b.id, { name: 'Batel', displayOrder: 2 })
  return { b, banho, ana, moema, batel }
}

beforeEach(async () => {
  await resetDb()
  s = await montar()
  businessId = s.b.id
  dono = await ctxWithRole(s.b, 'OWNER', { now: SEGUNDA_08H })
  guards.requireTenant.mockResolvedValue(dono)
})
afterEach(() => guards.requireTenant.mockReset())

describe('ficha do profissional: Atende em', () => {
  test('todas as unidades marcadas viram "sem ligação", sem depender de um total enviado pelo navegador', async () => {
    const r = await salvarUnidadesDoProfissional(ini, form({ id: s.ana.id, total: '1', unitIds: [s.moema.id, s.batel.id] }))
    expect(r.ok).toBe(true)
    expect(await prisma.professionalUnit.count({ where: { businessId } })).toBe(0)
  })

  test('uma só marcada grava a ligação; nenhuma marcada é erro de campo', async () => {
    expect((await salvarUnidadesDoProfissional(ini, form({ id: s.ana.id, unitIds: [s.batel.id] }))).ok).toBe(true)
    expect((await prisma.professionalUnit.findMany({ where: { businessId } })).map((l) => l.unitId)).toEqual([s.batel.id])
    const r = await salvarUnidadesDoProfissional(ini, form({ id: s.ana.id }))
    expect(r.ok).toBe(false)
    expect(r.fields['unitIds']).toBe('Marque pelo menos uma unidade.')
  })

  test('quem não gerencia a equipe é recusado', async () => {
    guards.requireTenant.mockResolvedValue(await ctxWithRole(s.b, 'PROFESSIONAL'))
    const r = await salvarUnidadesDoProfissional(ini, form({ id: s.ana.id, unitIds: [s.batel.id] }))
    expect(r.ok).toBe(false)
    expect(await prisma.professionalUnit.count({ where: { businessId } })).toBe(0)
  })
})

describe('Configurações → Unidades', () => {
  test('cria, salva, arquiva (some das ativas), restaura e reordena', async () => {
    const c = await criarUnidade(ini, form({ name: 'Pinheiros', addressLine: 'Rua A, 1', city: 'São Paulo', state: 'sp', postalCode: '05422-000', phone: '' }))
    expect(c.ok).toBe(true)
    const nova = await prisma.unit.findFirstOrThrow({ where: { businessId, name: 'Pinheiros' } })
    expect(nova.state).toBe('SP')
    expect((await salvarUnidade(ini, form({ id: nova.id, name: 'Pinheiros 2', addressLine: 'Rua B', city: 'São Paulo', state: 'SP', postalCode: '', phone: '', active: 'on' }))).ok).toBe(true)
    expect((await prisma.unit.findUniqueOrThrow({ where: { id: nova.id } })).name).toBe('Pinheiros 2')
    expect((await arquivarUnidade(ini, form({ id: nova.id }))).ok).toBe(true)
    expect((await prisma.unit.findUniqueOrThrow({ where: { id: nova.id } })).archivedAt).not.toBeNull()
    expect((await restaurarUnidade(ini, form({ id: nova.id }))).ok).toBe(true)
    expect((await prisma.unit.findUniqueOrThrow({ where: { id: nova.id } })).archivedAt).toBeNull()
    const ids = [s.moema.id, s.batel.id, nova.id].join(',')
    expect((await moverUnidade(ini, form({ id: s.batel.id, sentido: 'up', ids }))).ok).toBe(true)
    expect((await prisma.unit.findMany({ where: { businessId, archivedAt: null }, orderBy: { displayOrder: 'asc' } })).map((u) => u.name).slice(0, 2)).toEqual(['Batel', 'Moema'])
  })

  test('arquivar tira as ligações da unidade; só manage_settings escreve', async () => {
    await linkProfessionalUnits(businessId, s.ana.id, [s.moema.id])
    await arquivarUnidade(ini, form({ id: s.moema.id }))
    expect(await prisma.professionalUnit.count({ where: { businessId } })).toBe(0)
    guards.requireTenant.mockResolvedValue(await ctxWithRole(s.b, 'PROFESSIONAL'))
    expect((await criarUnidade(ini, form({ name: 'X' }))).ok).toBe(false)
  })

  test('CEP: devolve rua, cidade e estado; CEP que não existe volta como mensagem', async () => {
    const ok = await consultarCepDaUnidade(ini, form({ cep: '01310-100' }))
    expect(ok).toMatchObject({ ok: true, values: { street: 'Rua das Flores', city: 'São Paulo', state: 'SP' } })
    const nao = await consultarCepDaUnidade(ini, form({ cep: '00000000' }))
    expect(nao.ok).toBe(false)
    expect(nao.message).toMatch(/CEP não encontrado/)
  })
})

describe('Editar o atendimento: unidade', () => {
  test('troca a unidade (quem atende nela) e recusa a que o profissional não atende', async () => {
    await linkProfessionalUnits(businessId, s.ana.id, [s.moema.id])
    const c = await makeCustomer(businessId)
    const cliente = await makeCtx(s.b, { actor: { kind: 'customer', customerId: c.id, name: c.name }, now: SEGUNDA_08H })
    const a = await bookAppointment(cliente, { serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.ana.id, unitId: s.moema.id })
    const recusada = await ajustarAtendimento(ini, form({ id: a.id, unitId: s.batel.id }))
    expect(recusada.ok).toBe(false)
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).unitId).toBe(s.moema.id)
    await prisma.professionalUnit.deleteMany({ where: { businessId } })
    expect((await ajustarAtendimento(ini, form({ id: a.id, unitId: s.batel.id }))).ok).toBe(true)
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).unitId).toBe(s.batel.id)
  })

  test('sem mudar a unidade, o ajuste não a manda ao domínio', async () => {
    const c = await makeCustomer(businessId)
    const cliente = await makeCtx(s.b, { actor: { kind: 'customer', customerId: c.id, name: c.name }, now: SEGUNDA_08H })
    const a = await bookAppointment(cliente, { serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.ana.id, unitId: s.moema.id })
    expect((await ajustarAtendimento(ini, form({ id: a.id, unitId: s.moema.id, notes: 'oi' }))).ok).toBe(true)
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).notes).toBe('oi')
  })
})
