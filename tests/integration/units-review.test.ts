import { beforeEach, describe, expect, test } from 'vitest'
import { prisma } from '@/server/db/client'
import { getOnboarding, markOnboardingStep } from '@/server/domain/onboarding/progress'
import { bookAppointment } from '@/server/domain/scheduling/appointments'
import { listCandidates } from '@/server/domain/scheduling/availability'
import { getAgendaPage } from '@/server/domain/scheduling/agenda-page'
import { getUnitChoices } from '@/server/domain/units/choices'
import { lookupUnitPostalCode } from '@/server/domain/units/cep'
import { collapseToAllUnits, setProfessionalUnits } from '@/server/domain/units/professional-units'
import { archiveUnit, createUnit, updateUnit } from '@/server/domain/units/units'
import { resetDb } from '../setup/db'
import { domainError } from '../setup/expect'
import { ctxWithRole, linkProfessionalUnits, makeBusiness, makeCtx, makeCustomer, makeOnboarding, makeProfessional, makeService, makeUnit, makeWorkingHours } from '../setup/factories'

beforeEach(resetDb)

const SEGUNDA_08H = new Date('2026-11-16T11:00:00Z')
const DEZ = new Date('2026-11-16T13:00:00Z')

/** Duas unidades; Caio atende só em Moema. */
async function montar() {
  const b = await makeBusiness()
  const banho = await makeService(b.id, { name: 'Banho', durationMin: 60, priceCents: 8000 })
  const caio = await makeProfessional(b.id, { name: 'Caio', displayOrder: 1, serviceIds: [banho.id] })
  const ana = await makeProfessional(b.id, { name: 'Ana', displayOrder: 2, serviceIds: [banho.id] })
  for (const p of [caio, ana]) await makeWorkingHours(b.id, p.id, 'MONDAY', [{ startMin: 540, endMin: 720 }])
  const moema = await makeUnit(b.id, { name: 'Moema', displayOrder: 1 })
  const batel = await makeUnit(b.id, { name: 'Batel', displayOrder: 2 })
  await linkProfessionalUnits(b.id, caio.id, [moema.id])
  const dono = await makeCtx(b, { now: SEGUNDA_08H })
  return { b, banho, caio, ana, moema, batel, dono }
}

describe('arquivar e desativar unidade', () => {
  test('arquivar apaga as ligações: quem só atendia nela volta a atender em todas, em vez de sumir', async () => {
    const s = await montar()
    await archiveUnit(s.dono, s.moema.id)
    expect(await prisma.professionalUnit.count({ where: { businessId: s.b.id } })).toBe(0)
    const nomes = (await listCandidates(s.dono, [s.banho.id], s.dono.db, s.batel.id)).map((c) => c.id)
    expect(nomes).toContain(s.caio.id)
  })

  test('desativar também apaga as ligações; renomear não', async () => {
    const s = await montar()
    await updateUnit(s.dono, s.moema.id, { name: 'Moema Nova' })
    expect(await prisma.professionalUnit.count({ where: { businessId: s.b.id } })).toBe(1)
    await updateUnit(s.dono, s.moema.id, { active: false })
    expect(await prisma.professionalUnit.count({ where: { businessId: s.b.id } })).toBe(0)
  })

  test('com 3 unidades, arquivar uma deixa o profissional visível nas escolhas do cliente', async () => {
    const s = await montar()
    await createUnit(s.dono, { name: 'Pinheiros' })
    const c = await makeCustomer(s.b.id)
    const cliente = await makeCtx(s.b, { actor: { kind: 'customer', customerId: c.id, name: c.name }, now: SEGUNDA_08H })
    await archiveUnit(s.dono, s.moema.id)
    const r = await getUnitChoices(cliente, [s.banho.id])
    expect(r.units.map((u) => u.name)).toEqual(['Batel', 'Pinheiros'])
  })
})

describe('Google Agenda e endereço da unidade', () => {
  async function comAtendimento() {
    const s = await montar()
    const c = await makeCustomer(s.b.id)
    const cliente = await makeCtx(s.b, { actor: { kind: 'customer', customerId: c.id, name: c.name }, now: SEGUNDA_08H })
    const a = await bookAppointment(cliente, { serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.ana.id, unitId: s.batel.id })
    await prisma.calendarSync.deleteMany({ where: { businessId: s.b.id } })
    return { s, a }
  }

  test('mudar o endereço reenfileira os atendimentos futuros da unidade; salvar o mesmo endereço não', async () => {
    const { s, a } = await comAtendimento()
    await updateUnit(s.dono, s.batel.id, { addressLine: s.batel.addressLine, city: s.batel.city, state: s.batel.state })
    expect(await prisma.calendarSync.count({ where: { appointmentId: a.id } })).toBe(0)
    await updateUnit(s.dono, s.batel.id, { addressLine: 'Rua Nova, 99' })
    expect((await prisma.calendarSync.findUniqueOrThrow({ where: { appointmentId: a.id } })).generation).toBe(1)
    await updateUnit(s.dono, s.batel.id, { name: 'Batel Premium' })
    expect((await prisma.calendarSync.findUniqueOrThrow({ where: { appointmentId: a.id } })).generation).toBe(2)
  })

  test('outro telefone não reenfileira', async () => {
    const { s, a } = await comAtendimento()
    await updateUnit(s.dono, s.batel.id, { phone: '41999990000' })
    expect(await prisma.calendarSync.count({ where: { appointmentId: a.id } })).toBe(0)
  })
})

describe('"atende em todas" decidido pelo servidor', () => {
  test('todas as ativas marcadas viram lista vazia; faltando uma, fica a lista', async () => {
    const s = await montar()
    expect(await collapseToAllUnits(s.dono, [s.moema.id, s.batel.id])).toEqual([])
    expect(await collapseToAllUnits(s.dono, [s.moema.id])).toEqual([s.moema.id])
    await updateUnit(s.dono, s.batel.id, { active: false })
    expect(await collapseToAllUnits(s.dono, [s.moema.id])).toEqual([])
  })

  test('uma unidade nova criada depois não fica de fora de quem atende em todas', async () => {
    const s = await montar()
    await setProfessionalUnits(s.dono, s.caio.id, await collapseToAllUnits(s.dono, [s.moema.id, s.batel.id]))
    const nova = await createUnit(s.dono, { name: 'Pinheiros' })
    const nomes = (await listCandidates(s.dono, [s.banho.id], s.dono.db, nova.id)).map((c) => c.id)
    expect(nomes).toContain(s.caio.id)
  })
})

describe('agenda: quem pode receber marcação', () => {
  test('`bookable` traz todos os ativos mesmo com o filtro de unidade', async () => {
    const s = await montar()
    const page = await getAgendaPage(s.dono, { unidade: s.batel.id })
    expect(page.professionals.map((p) => p.name)).toEqual(['Ana'])
    expect(page.bookable.map((p) => p.name).sort()).toEqual(['Ana', 'Caio'])
  })
})

describe('começo da conta: passo Unidades em conta antiga', () => {
  test('quem já passou da Loja e de outros passos sem ver Unidades não fica com o passo pendente', async () => {
    const b = await makeBusiness()
    await makeOnboarding(b.id)
    const dono = await ctxWithRole(b, 'OWNER')
    await markOnboardingStep(dono, 'STORE', 'done')
    expect((await getOnboarding(dono))?.steps.find((x) => x.key === 'UNITS')?.status).toBe('todo')
    await markOnboardingStep(dono, 'BRAND', 'done')
    const v = await getOnboarding(dono)
    expect(v?.steps.find((x) => x.key === 'UNITS')?.status).toBe('done')
    expect(v?.current).not.toBe('UNITS')
  })
})

describe('CEP da unidade', () => {
  test('devolve rua, cidade e estado; CEP que não existe e CEP inválido dão erro; só manage_settings', async () => {
    const b = await makeBusiness()
    const dono = await ctxWithRole(b, 'OWNER')
    expect(await lookupUnitPostalCode(dono, '01310-100')).toEqual({ street: 'Rua das Flores', city: 'São Paulo', state: 'SP' })
    expect((await domainError(lookupUnitPostalCode(dono, '00000000'))).code).toBe('not_found')
    expect((await domainError(lookupUnitPostalCode(dono, '123'))).code).toBe('validation')
    expect((await domainError(lookupUnitPostalCode(await ctxWithRole(b, 'PROFESSIONAL'), '01310100'))).code).toBe('forbidden')
  })
})
