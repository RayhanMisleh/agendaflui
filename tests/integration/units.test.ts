import { prisma } from '@/server/db/client'
import { getAgenda } from '@/server/domain/scheduling/agenda'
import { getAvailability, listAvailableDays } from '@/server/domain/scheduling/availability'
import { adjustAppointment, bookAppointment, getAppointment, rescheduleAppointment } from '@/server/domain/scheduling/appointments'
import { getRebookSuggestion } from '@/server/domain/scheduling/customer-home'
import { getStorefront } from '@/server/domain/storefront/storefront'
import { listProfessionals } from '@/server/domain/team/professionals'
import { getUnitChoices } from '@/server/domain/units/choices'
import { setProfessionalUnits } from '@/server/domain/units/professional-units'
import {
  archiveUnit,
  createUnit,
  getUnit,
  getUnitSettings,
  listUnits,
  multiUnit,
  reorderUnits,
  restoreUnit,
  setFranchise,
  updateUnit,
} from '@/server/domain/units/units'
import { resetDb } from '../setup/db'
import { domainError } from '../setup/expect'
import {
  ctxWithRole,
  linkProfessionalUnits,
  makeBusiness,
  makeCtx,
  makeCustomer,
  makeProfessional,
  makeService,
  makeUnit,
  makeWorkingHours,
} from '../setup/factories'

beforeEach(resetDb)

const MANHA = { startMin: 540, endMin: 720 }
/** Segunda-feira, 08:00 em São Paulo. */
const SEGUNDA_08H = new Date('2026-11-16T11:00:00Z')
const SEGUNDA = '2026-11-16'
const DEZ = new Date('2026-11-16T13:00:00Z')

/** Conta de duas unidades: Ana só no Batel, Caio só na Água Verde, Duda (sem unidade ligada) em todas. */
async function montar(o: { unidades?: boolean } = {}) {
  const b = await makeBusiness()
  await prisma.businessSettings.update({ where: { businessId: b.id }, data: { slotStepMin: 30 } })
  const banho = await makeService(b.id, { name: 'Banho', durationMin: 60, priceCents: 8000 })
  const ana = await makeProfessional(b.id, { name: 'Ana', displayOrder: 1, serviceIds: [banho.id] })
  const caio = await makeProfessional(b.id, { name: 'Caio', displayOrder: 2, serviceIds: [banho.id] })
  const duda = await makeProfessional(b.id, { name: 'Duda', displayOrder: 3, serviceIds: [banho.id] })
  for (const p of [ana, caio, duda]) await makeWorkingHours(b.id, p.id, 'MONDAY', [MANHA])
  const batel = o.unidades === false ? null : await makeUnit(b.id, { name: 'Batel', displayOrder: 1 })
  const agua = o.unidades === false ? null : await makeUnit(b.id, { name: 'Água Verde', displayOrder: 2 })
  if (batel && agua) {
    await linkProfessionalUnits(b.id, ana.id, [batel.id])
    await linkProfessionalUnits(b.id, caio.id, [agua.id])
  }
  const dono = await makeCtx(b, { now: SEGUNDA_08H })
  const c = await makeCustomer(b.id)
  const cliente = await makeCtx(b, { actor: { kind: 'customer', customerId: c.id, name: c.name }, now: SEGUNDA_08H })
  return { b, banho, ana, caio, duda, batel, agua, dono, cliente, c }
}

const un = <T>(v: T | null): T => {
  if (v === null) throw new Error('unidade ausente')
  return v
}

describe('unidades: cadastro', () => {
  test('multiUnit só conta ativas e não arquivadas (0 ou 1 = uma unidade)', async () => {
    const b = await makeBusiness()
    const dono = await makeCtx(b)
    expect(await multiUnit(dono)).toBe(false)
    const a = await createUnit(dono, { name: 'Centro' })
    expect(await multiUnit(dono)).toBe(false)
    const c = await createUnit(dono, { name: 'Batel' })
    expect(await multiUnit(dono)).toBe(true)
    await updateUnit(dono, c.id, { active: false })
    expect(await multiUnit(dono)).toBe(false)
    await updateUnit(dono, c.id, { active: true })
    await archiveUnit(dono, a.id)
    expect(await multiUnit(dono)).toBe(false)
  })

  test('cria no fim da ordem, normaliza CEP, UF e telefone, e audita', async () => {
    const b = await makeBusiness()
    const dono = await makeCtx(b)
    const u1 = await createUnit(dono, { name: ' Batel ', addressLine: 'Av. do Batel, 100', city: 'Curitiba', state: 'pr', postalCode: '80420-090', phone: '(41) 99999-1234' })
    const u2 = await createUnit(dono, { name: 'Água Verde' })
    expect(u1).toMatchObject({ name: 'Batel', state: 'PR', postalCode: '80420090', postalCodeLabel: '80420-090', phone: '5541999991234', phoneLabel: '(41) 99999-1234', displayOrder: 1 })
    expect(u1.addressLabel).toBe('Av. do Batel, 100, Curitiba - PR, 80420-090')
    expect(u2).toMatchObject({ displayOrder: 2, addressLabel: '', phone: null })
    expect(await prisma.auditLog.count({ where: { businessId: b.id, action: 'unit.created' } })).toBe(2)
  })

  test('valida nome, estado e CEP; nome repetido entre as não arquivadas é conflito', async () => {
    const b = await makeBusiness()
    const dono = await makeCtx(b)
    expect((await domainError(createUnit(dono, { name: '  ' }))).fields).toHaveProperty('name')
    expect((await domainError(createUnit(dono, { name: 'A', state: 'Paraná' }))).fields).toHaveProperty('state')
    expect((await domainError(createUnit(dono, { name: 'A', postalCode: '123' }))).fields).toHaveProperty('postalCode')
    const a = await createUnit(dono, { name: 'Batel' })
    expect((await domainError(createUnit(dono, { name: 'batel' }))).code).toBe('conflict')
    await archiveUnit(dono, a.id)
    await createUnit(dono, { name: 'Batel' })
    expect((await domainError(restoreUnit(dono, a.id))).code).toBe('conflict')
  })

  test('atualiza, arquiva (repetir não faz nada) e restaura no fim da ordem', async () => {
    const b = await makeBusiness()
    const dono = await makeCtx(b)
    const a = await createUnit(dono, { name: 'A' })
    await createUnit(dono, { name: 'B' })
    expect((await updateUnit(dono, a.id, { city: 'Curitiba' })).city).toBe('Curitiba')
    await archiveUnit(dono, a.id)
    await archiveUnit(dono, a.id)
    expect(await prisma.auditLog.count({ where: { businessId: b.id, action: 'unit.archived' } })).toBe(1)
    expect((await domainError(updateUnit(dono, a.id, { city: 'X' }))).code).toBe('conflict')
    expect((await listUnits(dono)).map((u) => u.name)).toEqual(['B'])
    expect((await listUnits(dono, { includeArchived: true })).map((u) => u.name)).toEqual(['A', 'B'])
    expect((await restoreUnit(dono, a.id)).displayOrder).toBe(3)
  })

  test('reordena; lista que não é o conjunto atual é recusada', async () => {
    const b = await makeBusiness()
    const dono = await makeCtx(b)
    const a = await createUnit(dono, { name: 'A' })
    const c = await createUnit(dono, { name: 'C' })
    await reorderUnits(dono, [c.id, a.id])
    expect((await listUnits(dono)).map((u) => u.name)).toEqual(['C', 'A'])
    expect((await domainError(reorderUnits(dono, [a.id]))).reason).toBe('changed')
  })

  test('só quem tem manage_settings escreve; o cliente só vê as ativas', async () => {
    const s = await montar()
    const pro = await ctxWithRole(s.b, 'PROFESSIONAL', { now: SEGUNDA_08H })
    expect((await domainError(createUnit(pro, { name: 'X' }))).code).toBe('forbidden')
    expect((await domainError(setFranchise(pro, true))).code).toBe('forbidden')
    expect((await domainError(createUnit(s.cliente, { name: 'X' }))).code).toBe('forbidden')
    await updateUnit(s.dono, un(s.agua).id, { active: false })
    expect((await listUnits(s.cliente, { includeInactive: true })).map((u) => u.name)).toEqual(['Batel'])
    expect((await domainError(getUnit(s.cliente, un(s.agua).id))).code).toBe('not_found')
    expect((await listUnits(s.dono, { includeInactive: true })).map((u) => u.name)).toEqual(['Batel', 'Água Verde'])
  })

  test('isolamento: uma conta não vê nem altera as unidades da outra', async () => {
    const s = await montar()
    const outra = await makeBusiness()
    const outroDono = await makeCtx(outra)
    expect(await listUnits(outroDono)).toEqual([])
    expect((await domainError(getUnit(outroDono, un(s.batel).id))).code).toBe('not_found')
    expect((await domainError(updateUnit(outroDono, un(s.batel).id, { name: 'X' }))).code).toBe('not_found')
    expect((await domainError(setProfessionalUnits(outroDono, s.ana.id, []))).code).toBe('not_found')
    const pOutra = await makeProfessional(outra.id, { name: 'Zé' })
    expect((await domainError(setProfessionalUnits(outroDono, pOutra.id, [un(s.batel).id]))).fields).toHaveProperty('unitIds')
  })

  test('o banco recusa agendamento com unidade de outra conta (FK composta)', async () => {
    const s = await montar()
    const outra = await makeBusiness()
    const alheia = await makeUnit(outra.id)
    const ag = await bookAppointment(s.dono, { customerId: s.c.id, professionalId: s.duda.id, serviceIds: [s.banho.id], startsAt: DEZ, unitId: un(s.batel).id })
    await expect(prisma.appointment.update({ where: { id: ag.id }, data: { unitId: alheia.id } })).rejects.toThrow()
  })

  test('franquia: grava, é idempotente e aparece nas configurações', async () => {
    const b = await makeBusiness()
    const dono = await makeCtx(b)
    expect((await getUnitSettings(dono)).isFranchise).toBe(false)
    await setFranchise(dono, true)
    await setFranchise(dono, true)
    expect(await prisma.auditLog.count({ where: { businessId: b.id, action: 'business.franchise_set' } })).toBe(1)
    expect(await getUnitSettings(dono)).toMatchObject({ isFranchise: true, multi: false, units: [] })
  })
})

describe('unidades: profissionais', () => {
  test('liga e desliga; a visão traz unitIds e o filtro por unidade inclui quem atende em todas', async () => {
    const s = await montar()
    const batel = un(s.batel).id
    const nomes = async (unitId: string) => (await listProfessionals(s.dono, { unitId })).map((p) => p.name)
    expect(await nomes(batel)).toEqual(['Ana', 'Duda'])
    expect(await nomes(un(s.agua).id)).toEqual(['Caio', 'Duda'])
    await setProfessionalUnits(s.dono, s.duda.id, [batel])
    expect(await nomes(un(s.agua).id)).toEqual(['Caio'])
    expect((await listProfessionals(s.dono)).find((p) => p.name === 'Duda')?.unitIds).toEqual([batel])
    await setProfessionalUnits(s.dono, s.duda.id, [])
    expect(await nomes(un(s.agua).id)).toEqual(['Caio', 'Duda'])
  })

  test('recusa unidade arquivada; só manage_team altera; repetir não audita', async () => {
    const s = await montar()
    const gerente = await ctxWithRole(s.b, 'MANAGER', { now: SEGUNDA_08H })
    const pro = await ctxWithRole(s.b, 'PROFESSIONAL', { now: SEGUNDA_08H })
    await archiveUnit(s.dono, un(s.agua).id)
    expect((await domainError(setProfessionalUnits(s.dono, s.ana.id, [un(s.agua).id]))).code).toBe('validation')
    expect((await domainError(setProfessionalUnits(pro, s.ana.id, []))).code).toBe('forbidden')
    await setProfessionalUnits(gerente, s.duda.id, [un(s.batel).id])
    await setProfessionalUnits(gerente, s.duda.id, [un(s.batel).id])
    expect(await prisma.auditLog.count({ where: { businessId: s.b.id, action: 'professional.units_set' } })).toBe(1)
  })

  test('escolha do cliente: só unidades com profissional que faz os serviços; uma unidade só a tela pula', async () => {
    const s = await montar()
    expect((await getUnitChoices(s.cliente, [s.banho.id])).units.map((u) => u.name)).toEqual(['Batel', 'Água Verde'])
    const tosa = await makeService(s.b.id, { name: 'Tosa', durationMin: 30, priceCents: 5000 })
    await prisma.professionalService.create({ data: { businessId: s.b.id, professionalId: s.ana.id, serviceId: tosa.id } })
    const so = await getUnitChoices(s.cliente, [tosa.id])
    expect(so).toMatchObject({ required: true })
    expect(so.units.map((u) => u.name)).toEqual(['Batel'])
    await prisma.professionalService.deleteMany({ where: { professionalId: s.ana.id, serviceId: tosa.id } })
    expect((await getUnitChoices(s.cliente, [tosa.id])).units).toEqual([])
  })

  test('conta de uma unidade: nenhuma escolha', async () => {
    const s = await montar({ unidades: false })
    await makeUnit(s.b.id, { name: 'Única' })
    expect(await getUnitChoices(s.cliente, [s.banho.id])).toEqual({ required: false, units: [] })
  })
})

describe('unidades: disponibilidade', () => {
  test('cada unidade oferece só os profissionais que atendem nela', async () => {
    const s = await montar()
    const batel = await getAvailability(s.cliente, { date: SEGUNDA, serviceIds: [s.banho.id], unitId: un(s.batel).id })
    expect(batel.slots[0]?.professionalIds).toEqual([s.ana.id, s.duda.id])
    const agua = await getAvailability(s.cliente, { date: SEGUNDA, serviceIds: [s.banho.id], unitId: un(s.agua).id })
    expect(agua.slots[0]?.professionalIds).toEqual([s.caio.id, s.duda.id])
    const so = await getAvailability(s.cliente, { date: SEGUNDA, serviceIds: [s.banho.id], unitId: un(s.batel).id, professionalId: s.ana.id })
    expect(so.slots[0]?.professionalIds).toEqual([s.ana.id])
  })

  test('em várias unidades a unidade é obrigatória e válida; profissional fora dela é recusado', async () => {
    const s = await montar()
    const q = { date: SEGUNDA, serviceIds: [s.banho.id] }
    expect((await domainError(getAvailability(s.cliente, q))).fields).toHaveProperty('unitId')
    expect((await domainError(getAvailability(s.cliente, { ...q, unitId: 'x' }))).fields).toHaveProperty('unitId')
    expect((await domainError(getAvailability(s.cliente, { ...q, unitId: crypto.randomUUID() }))).fields).toHaveProperty('unitId')
    expect((await domainError(getAvailability(s.cliente, { ...q, unitId: un(s.batel).id, professionalId: s.caio.id }))).fields).toHaveProperty('professionalId')
  })

  test('dia ocupado numa unidade segue livre na outra para quem atende só lá', async () => {
    const s = await montar()
    await prisma.professional.update({ where: { id: s.duda.id }, data: { active: false } })
    await bookAppointment(s.dono, { customerId: s.c.id, professionalId: s.ana.id, serviceIds: [s.banho.id], startsAt: DEZ, unitId: un(s.batel).id })
    const dias = (unitId: string) => listAvailableDays(s.cliente, { from: SEGUNDA, to: SEGUNDA, serviceIds: [s.banho.id], unitId })
    expect((await dias(un(s.batel).id))[0]?.available).toBe(true)
    const inicios = async (unitId: string) => (await getAvailability(s.cliente, { date: SEGUNDA, serviceIds: [s.banho.id], unitId })).slots.map((x) => x.startsAt.toISOString())
    expect(await inicios(un(s.batel).id)).not.toContain(DEZ.toISOString())
    expect(await inicios(un(s.agua).id)).toContain(DEZ.toISOString())
  })

  test('conta de uma unidade: unitId ignorado, tudo como antes', async () => {
    const s = await montar({ unidades: false })
    const u = await makeUnit(s.b.id, { name: 'Única' })
    const sem = await getAvailability(s.cliente, { date: SEGUNDA, serviceIds: [s.banho.id] })
    const com = await getAvailability(s.cliente, { date: SEGUNDA, serviceIds: [s.banho.id], unitId: u.id })
    expect(com).toEqual(sem)
    expect(sem.slots[0]?.professionalIds).toEqual([s.ana.id, s.caio.id, s.duda.id])
  })
})

describe('unidades: marcação', () => {
  test('grava a unidade, mostra na visão e audita; cliente também', async () => {
    const s = await montar()
    const v = await bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, unitId: un(s.agua).id })
    expect(v.unit).toMatchObject({ id: un(s.agua).id, name: 'Água Verde', addressLabel: 'Rua das Flores, 10, Curitiba - PR' })
    expect([s.caio.id, s.duda.id]).toContain(v.professional.id)
    expect((await getAppointment(s.dono, v.id)).unit?.name).toBe('Água Verde')
    const linha = await prisma.appointment.findUniqueOrThrow({ where: { id: v.id } })
    expect(linha.unitId).toBe(un(s.agua).id)
    const log = await prisma.auditLog.findFirstOrThrow({ where: { businessId: s.b.id, action: 'appointment.booked' } })
    expect(log.metadata).toMatchObject({ unitId: un(s.agua).id })
  })

  test('"qualquer um" escolhe só entre quem atende na unidade', async () => {
    const s = await montar()
    await prisma.professional.update({ where: { id: s.duda.id }, data: { active: false } })
    const v = await bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, unitId: un(s.batel).id })
    expect(v.professional.id).toBe(s.ana.id)
    // Ana ocupada e Caio livre só na Água Verde: o Batel não tem mais ninguém.
    const e = await domainError(bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, unitId: un(s.batel).id }))
    expect(e.reason).toBe('slot_taken')
  })

  test('em várias unidades a unidade é obrigatória, para o cliente e para a equipe', async () => {
    const s = await montar()
    const base = { serviceIds: [s.banho.id], startsAt: DEZ }
    expect((await domainError(bookAppointment(s.cliente, base))).fields).toHaveProperty('unitId')
    expect((await domainError(bookAppointment(s.dono, { ...base, customerId: s.c.id }))).fields).toHaveProperty('unitId')
    expect((await domainError(bookAppointment(s.dono, { ...base, customerId: s.c.id, unitId: crypto.randomUUID() }))).fields).toHaveProperty('unitId')
    await updateUnit(s.dono, un(s.agua).id, { active: false })
    await createUnit(s.dono, { name: 'Centro' })
    expect((await domainError(bookAppointment(s.cliente, { ...base, unitId: un(s.agua).id }))).fields).toHaveProperty('unitId')
  })

  test('profissional que não atende na unidade é recusado com mensagem clara', async () => {
    const s = await montar()
    const e = await domainError(bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.caio.id, unitId: un(s.batel).id }))
    expect(e.fields?.['professionalId']).toMatch(/não atende nesta unidade/)
  })

  test('conta de uma unidade: unitId é ignorado e o agendamento fica sem unidade', async () => {
    const s = await montar({ unidades: false })
    const u = await makeUnit(s.b.id, { name: 'Única' })
    const v = await bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, unitId: u.id })
    expect(v.unit).toBeNull()
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: v.id } })).unitId).toBeNull()
    const sem = await bookAppointment(s.dono, { customerId: s.c.id, serviceIds: [s.banho.id], startsAt: new Date(DEZ.getTime() + 3_600_000) })
    expect(sem.unit).toBeNull()
  })

  test('a mesma chave de idempotência com outra unidade é outro pedido', async () => {
    const s = await montar()
    const base = { serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.duda.id, idempotencyKey: 'k1' }
    const a = await bookAppointment(s.cliente, { ...base, unitId: un(s.batel).id })
    expect((await bookAppointment(s.cliente, { ...base, unitId: un(s.batel).id })).id).toBe(a.id)
    expect((await domainError(bookAppointment(s.cliente, { ...base, unitId: un(s.agua).id }))).reason).toBe('idempotency_key_reused')
  })

  test('arquivar a unidade não apaga atendimentos: continuam válidos e visíveis', async () => {
    const s = await montar()
    const v = await bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, unitId: un(s.batel).id, professionalId: s.ana.id })
    await archiveUnit(s.dono, un(s.batel).id)
    expect((await getAppointment(s.cliente, v.id)).unit?.name).toBe('Batel')
    const remarcado = await rescheduleAppointment(s.cliente, v.id, { startsAt: new Date(DEZ.getTime() + 3_600_000) })
    expect(remarcado.unit?.name).toBe('Batel')
  })
})

describe('unidades: remarcar e ajustar', () => {
  test('remarcar mantém a unidade e recusa profissional que não atende nela', async () => {
    const s = await montar()
    const v = await bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.ana.id, unitId: un(s.batel).id })
    const outro = new Date(DEZ.getTime() + 3_600_000)
    const r = await rescheduleAppointment(s.cliente, v.id, { startsAt: outro })
    expect(r).toMatchObject({ professional: { id: s.ana.id } })
    expect(r.unit?.id).toBe(un(s.batel).id)
    const e = await domainError(rescheduleAppointment(s.dono, v.id, { startsAt: outro, professionalId: s.caio.id }))
    expect(e.fields?.['professionalId']).toMatch(/não atende nesta unidade/)
    const ok = await rescheduleAppointment(s.dono, v.id, { startsAt: outro, professionalId: s.duda.id })
    expect(ok.professional.id).toBe(s.duda.id)
  })

  test('a disponibilidade de remarcar usa a unidade do agendamento, sem pedir unitId', async () => {
    const s = await montar()
    const v = await bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.ana.id, unitId: un(s.batel).id })
    const a = await getAvailability(s.cliente, { date: SEGUNDA, rescheduling: v.id })
    expect(a.slots.every((x) => !x.professionalIds.includes(s.caio.id))).toBe(true)
    expect(a.slots.length).toBeGreaterThan(0)
  })

  test('ajustar troca a unidade só se o profissional atende nela; a equipe apenas', async () => {
    const s = await montar()
    const v = await bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.duda.id, unitId: un(s.batel).id })
    const novo = await adjustAppointment(s.dono, v.id, { unitId: un(s.agua).id })
    expect(novo.unit?.name).toBe('Água Verde')
    expect((await domainError(adjustAppointment(s.cliente, v.id, { unitId: un(s.batel).id }))).code).toBe('forbidden')
    const ana = await bookAppointment(s.dono, { customerId: s.c.id, serviceIds: [s.banho.id], startsAt: new Date(DEZ.getTime() - 3_600_000), professionalId: s.ana.id, unitId: un(s.batel).id })
    expect((await domainError(adjustAppointment(s.dono, ana.id, { unitId: un(s.agua).id }))).fields?.['unitId']).toMatch(/não atende nesta unidade/)
    expect((await domainError(adjustAppointment(s.dono, ana.id, { unitId: crypto.randomUUID() }))).fields).toHaveProperty('unitId')
  })

  test('numa unidade só, ajustar com unitId é recusado', async () => {
    const s = await montar({ unidades: false })
    const u = await makeUnit(s.b.id)
    const v = await bookAppointment(s.dono, { customerId: s.c.id, serviceIds: [s.banho.id], startsAt: DEZ })
    expect((await domainError(adjustAppointment(s.dono, v.id, { unitId: u.id }))).fields).toHaveProperty('unitId')
  })
})

describe('unidades: agenda', () => {
  test('o filtro limita colunas e atendimentos à unidade; sem unidade aparecem em qualquer filtro', async () => {
    const s = await montar()
    await bookAppointment(s.dono, { customerId: s.c.id, serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.duda.id, unitId: un(s.batel).id })
    const antigo = await makeCustomer(s.b.id)
    await prisma.appointment.create({
      data: { businessId: s.b.id, customerId: antigo.id, professionalId: s.duda.id, startsAt: new Date(DEZ.getTime() + 7_200_000), endsAt: new Date(DEZ.getTime() + 10_800_000), status: 'CONFIRMED', source: 'PANEL', totalCents: 0, totalDurationMin: 60, createdByType: 'SYSTEM' },
    })
    const dia = async (unitId?: string) => (await getAgenda(s.dono, { from: SEGUNDA, to: SEGUNDA, ...(unitId ? { unitId } : {}) }))[0]?.professionals ?? []
    expect((await dia(un(s.batel).id)).map((p) => p.name)).toEqual(['Ana', 'Duda'])
    expect((await dia(un(s.agua).id)).map((p) => p.name)).toEqual(['Caio', 'Duda'])
    const duda = (await dia(un(s.agua).id)).find((p) => p.name === 'Duda')
    expect(duda?.appointments).toHaveLength(1)
    expect((await dia(un(s.batel).id)).find((p) => p.name === 'Duda')?.appointments).toHaveLength(2)
    expect((await dia()).map((p) => p.name)).toEqual(['Ana', 'Caio', 'Duda'])
  })
})

describe('unidades: cliente e vitrine', () => {
  test('"De novo" leva a unidade do último atendimento e só o profissional que atende nela; uma unidade só, nada novo', async () => {
    const s = await montar()
    const feito = await bookAppointment(s.cliente, { serviceIds: [s.banho.id], startsAt: DEZ, professionalId: s.ana.id, unitId: un(s.batel).id })
    await prisma.appointment.update({ where: { id: feito.id }, data: { status: 'COMPLETED' } })
    const depois = await makeCtx(s.b, { actor: { kind: 'customer', customerId: s.c.id, name: s.c.name }, now: new Date('2026-11-20T15:00:00Z') })
    const r = await getRebookSuggestion(depois)
    expect(r?.query).toBe(`?servicos=${s.banho.id}&unidade=${un(s.batel).id}&profissional=${s.ana.id}`)
    // A unidade sai do ar: sem unidade e sem profissional na sugestão (a escolha da unidade vem primeiro).
    await createUnit(s.dono, { name: 'Centro' })
    await updateUnit(s.dono, un(s.batel).id, { active: false })
    expect((await getRebookSuggestion(depois))?.query).toBe(`?servicos=${s.banho.id}`)
    const solo = await montar({ unidades: false })
    const f2 = await bookAppointment(solo.cliente, { serviceIds: [solo.banho.id], startsAt: DEZ, professionalId: solo.ana.id })
    await prisma.appointment.update({ where: { id: f2.id }, data: { status: 'COMPLETED' } })
    const ctx2 = await makeCtx(solo.b, { actor: { kind: 'customer', customerId: solo.c.id, name: solo.c.name }, now: new Date('2026-11-20T15:00:00Z') })
    expect((await getRebookSuggestion(ctx2))?.query).toBe(`?servicos=${solo.banho.id}&profissional=${solo.ana.id}`)
  })

  test('a vitrine lista as unidades ativas só em conta de várias; some com uma só', async () => {
    const s = await montar()
    const guest = await makeCtx(s.b, { actor: { kind: 'guest' }, now: SEGUNDA_08H })
    expect((await getStorefront(guest)).units.map((u) => u.name)).toEqual(['Batel', 'Água Verde'])
    await updateUnit(s.dono, un(s.agua).id, { active: false })
    expect((await getStorefront(guest)).units).toEqual([])
  })
})
