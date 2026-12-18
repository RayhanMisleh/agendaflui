import { beforeEach, describe, expect, test } from 'vitest'
import type { TenantContext } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import { getAgendaPage } from '@/server/domain/scheduling/agenda-page'
import { createTimeBlock } from '@/server/domain/team/time-blocks'
import { resetDb } from '../setup/db'
import { ctxWithRole, makeAppointment, makeBusiness, makeCustomer, makePet, makeProfessional, makeService, makeWorkingHours } from '../setup/factories'

beforeEach(resetDb)

const MANAUS = 'America/Manaus'
/** 2026-11-17 é terça. Instante de uma hora local de Manaus (UTC-4). */
const mn = (dia: number, h: number, m = 0): Date => new Date(Date.UTC(2026, 10, dia, h + 4, m))
const EXPEDIENTE = [{ startMin: 540, endMin: 1080 }]

async function montar(now: Date, timezone = MANAUS) {
  const b = await makeBusiness({ timezone })
  const servico = await makeService(b.id, { name: 'Banho', durationMin: 60, priceCents: 8000 })
  const ana = await makeProfessional(b.id, { name: 'Ana', displayOrder: 1, serviceIds: [servico.id] })
  for (const dia of ['MONDAY', 'TUESDAY', 'WEDNESDAY'] as const) await makeWorkingHours(b.id, ana.id, dia, EXPEDIENTE)
  const dono = await ctxWithRole(b, 'OWNER', { now })
  const cliente = await makeCustomer(b.id, { name: 'Marina' })
  const marcar = (startsAt: Date, status?: 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELED' | 'NO_SHOW') =>
    makeAppointment(b.id, { customerId: cliente.id, professionalId: ana.id, serviceId: servico.id, startsAt, ...(status ? { status } : {}) })
  return { b, ana, dono, marcar }
}

describe('minuto de agora e vagas passadas', () => {
  test('nowMin só existe quando a data é hoje', async () => {
    const s = await montar(mn(17, 11, 30))
    expect((await getAgendaPage(s.dono, { data: '2026-11-17' })).grid?.nowMin).toBe(690)
    expect((await getAgendaPage(s.dono, { data: '2026-11-18' })).grid?.nowMin).toBeNull()
    expect((await getAgendaPage(s.dono, { data: '2026-11-16' })).grid?.nowMin).toBeNull()
  })

  test('hoje as vagas livres só contam de agora em diante; amanhã contam o expediente todo; ontem não há', async () => {
    const s = await montar(mn(17, 12))
    // Passo de 15 minutos: de 12:00 às 18:00 são 24 vagas; o expediente todo (09:00 às 18:00), 36.
    expect((await getAgendaPage(s.dono, { data: '2026-11-17' })).summary.free).toBe(24)
    expect((await getAgendaPage(s.dono, { data: '2026-11-18' })).summary.free).toBe(36)
    expect((await getAgendaPage(s.dono, { data: '2026-11-16' })).summary.free).toBe(0)
  })
})

describe('draggable por situação', () => {
  test('só atendimento aberto pode ser arrastado; concluído, falta e cancelado não', async () => {
    const s = await montar(mn(17, 8))
    const ids = {
      PENDING: (await s.marcar(mn(17, 9), 'PENDING')).id,
      CONFIRMED: (await s.marcar(mn(17, 10), 'CONFIRMED')).id,
      COMPLETED: (await s.marcar(mn(17, 11), 'COMPLETED')).id,
      NO_SHOW: (await s.marcar(mn(17, 12), 'NO_SHOW')).id,
      CANCELED: (await s.marcar(mn(17, 13), 'CANCELED')).id,
    }
    const slips = (await getAgendaPage(s.dono, { data: '2026-11-17' })).columns.flatMap((c) => c.slips)
    const por = new Map(slips.map((x) => [x.id, x.draggable]))
    expect(por.get(ids.PENDING)).toBe(true)
    expect(por.get(ids.CONFIRMED)).toBe(true)
    expect(por.get(ids.COMPLETED)).toBe(false)
    expect(por.get(ids.NO_SHOW)).toBe(false)
    // O cancelado pode nem aparecer na agenda; se aparecer, não arrasta.
    if (por.has(ids.CANCELED)) expect(por.get(ids.CANCELED)).toBe(false)
  })
})

describe('semana que atravessa a troca do horário de verão', () => {
  test('em Nova York a semana de 26/10 a 01/11 tem 7 dias, e o dia de 25 horas conta cada atendimento no dia local', async () => {
    const s = await montar(new Date('2026-10-28T16:00:00Z'), 'America/New_York')
    await s.marcar(new Date('2026-11-01T03:30:00Z')) // 23:30 EDT de 31/10
    await s.marcar(new Date('2026-11-01T04:30:00Z')) // 00:30 EDT de 01/11
    await s.marcar(new Date('2026-11-02T04:30:00Z')) // 23:30 EST de 01/11 (24 h depois ainda é dia 1)
    await s.marcar(new Date('2026-11-02T05:30:00Z')) // 00:30 EST de 02/11: fora da semana
    const page = await getAgendaPage(s.dono, { visao: 'semana', data: '2026-10-28' })
    expect(page.strip.map((d) => d.date)).toEqual([
      '2026-10-26',
      '2026-10-27',
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
    ])
    const contagem = Object.fromEntries(page.strip.map((d) => [d.date, d.count]))
    expect(contagem['2026-10-31']).toBe(1)
    expect(contagem['2026-11-01']).toBe(2)
    expect(page.strip.reduce((soma, d) => soma + d.count, 0)).toBe(3)
    expect(page.weekColumns.map((c) => c.slips.length)).toEqual([0, 0, 0, 0, 0, 1, 2])
  })
})

describe('pet e encaixe na página', () => {
  test('fatia do dia traz petName e squeezeIn; normal e encaixe sobrepostos ficam em lanes 0 e 1 com lanes 2', async () => {
    const s = await montar(mn(17, 8))
    const cliente = await makeCustomer(s.b.id, { name: 'Marina' })
    const rex = await makePet(s.b.id, cliente.id, { name: 'Rex' })
    const thor = await makePet(s.b.id, cliente.id, { name: 'Thor' })
    const servico = await prisma.service.findFirstOrThrow({ where: { businessId: s.b.id } })
    const normal = await makeAppointment(s.b.id, { customerId: cliente.id, professionalId: s.ana.id, serviceId: servico.id, startsAt: mn(17, 10), petId: rex.id })
    const encaixe = await makeAppointment(s.b.id, { customerId: cliente.id, professionalId: s.ana.id, serviceId: servico.id, startsAt: mn(17, 10, 30), petId: thor.id, isSqueezeIn: true })
    const slips = (await getAgendaPage(s.dono, { data: '2026-11-17' })).columns.flatMap((c) => c.slips)
    const a = slips.find((x) => x.id === normal.id)
    const b = slips.find((x) => x.id === encaixe.id)
    expect(a).toMatchObject({ petName: 'Rex', squeezeIn: false })
    expect(b).toMatchObject({ petName: 'Thor', squeezeIn: true })
    expect([a?.box.lane, b?.box.lane].sort()).toEqual([0, 1])
    expect(a?.box.lanes).toBe(2)
    expect(b?.box.lanes).toBe(2)
  })

  test('detalhe traz pet { name, typeLabel } e squeezeIn', async () => {
    const s = await montar(mn(17, 8))
    const cliente = await makeCustomer(s.b.id, { name: 'Marina' })
    const rex = await makePet(s.b.id, cliente.id, { name: 'Rex', species: 'DOG', size: 'MEDIUM' })
    const servico = await prisma.service.findFirstOrThrow({ where: { businessId: s.b.id } })
    const ag = await makeAppointment(s.b.id, { customerId: cliente.id, professionalId: s.ana.id, serviceId: servico.id, startsAt: mn(17, 10), petId: rex.id, isSqueezeIn: true })
    const semPet = await s.marcar(mn(17, 14))
    const page = await getAgendaPage(s.dono, { data: '2026-11-17' })
    expect(page.details[ag.id]).toMatchObject({ pet: { id: rex.id, name: 'Rex', typeLabel: 'Cão médio' }, squeezeIn: true })
    expect(page.details[semPet.id]).toMatchObject({ pet: null, squeezeIn: false })
  })

  test('semana traz petName e squeezeIn nos itens; niche reflete a conta', async () => {
    const s = await montar(mn(17, 8))
    const cliente = await makeCustomer(s.b.id, { name: 'Marina' })
    const rex = await makePet(s.b.id, cliente.id, { name: 'Rex' })
    const servico = await prisma.service.findFirstOrThrow({ where: { businessId: s.b.id } })
    await makeAppointment(s.b.id, { customerId: cliente.id, professionalId: s.ana.id, serviceId: servico.id, startsAt: mn(17, 10), petId: rex.id, isSqueezeIn: true })
    const page = await getAgendaPage(s.dono, { visao: 'semana', data: '2026-11-17' })
    const item = page.weekColumns.flatMap((d) => d.slips)[0]
    expect(item).toMatchObject({ petName: 'Rex', squeezeIn: true })
    expect(page.niche === null || typeof page.niche.servesCats === 'boolean').toBe(true)
  })
})

/** Conta as chamadas às tabelas da conta (cada `findMany`, `count`... é uma ida ao banco). */
function contado(ctx: TenantContext): { ctx: TenantContext; chamadas: () => number; de: (tipo: string) => number } {
  let n = 0
  const tipos = new Map<string, number>()
  const conta = <T>(f: (...a: never[]) => T, alvo: object, nome: string) => (...a: never[]): T => {
    n += 1
    tipos.set(nome, (tipos.get(nome) ?? 0) + 1)
    return f.apply(alvo, a)
  }
  const db = new Proxy(ctx.db as object, {
    get(t, k, r) {
      const v: unknown = Reflect.get(t, k, r)
      if (v !== null && typeof v === 'object') {
        return new Proxy(v, { get: (o, m, rr) => { const f: unknown = Reflect.get(o, m, rr); return typeof f === 'function' ? conta(f as (...a: never[]) => unknown, o, `${String(k)}.${String(m)}`) : f } })
      }
      return typeof v === 'function' ? conta(v as (...a: never[]) => unknown, t, String(k)) : v
    },
  })
  return { ctx: { ...ctx, db: db as TenantContext['db'] }, chamadas: () => n, de: (tipo) => tipos.get(tipo) ?? 0 }
}

/** Duas profissionais com expediente de segunda a sexta e um atendimento por dia útil da semana de 16/11/2026. */
async function semana() {
  const b = await makeBusiness({ timezone: MANAUS })
  const servico = await makeService(b.id, { name: 'Banho', durationMin: 60, priceCents: 8000 })
  const ana = await makeProfessional(b.id, { name: 'Ana', displayOrder: 1, serviceIds: [servico.id] })
  const caio = await makeProfessional(b.id, { name: 'Caio', displayOrder: 2, serviceIds: [servico.id] })
  for (const p of [ana, caio]) for (const dia of ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'] as const) await makeWorkingHours(b.id, p.id, dia, EXPEDIENTE)
  const dono = await ctxWithRole(b, 'OWNER', { now: mn(17, 8) })
  const cliente = await makeCustomer(b.id, { name: 'Marina' })
  const marcar = (professionalId: string, startsAt: Date, status?: 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELED' | 'NO_SHOW') =>
    makeAppointment(b.id, { customerId: cliente.id, professionalId, serviceId: servico.id, startsAt, ...(status ? { status } : {}) })
  for (let dia = 16; dia <= 20; dia++) await marcar(ana.id, mn(dia, 10))
  return { b, servico, ana, caio, dono, cliente, marcar }
}

describe('carga da semana', () => {
  test('uma leitura da semana serve dia e semana: poucas consultas, sem laço por dia', async () => {
    const s = await semana()
    for (const visao of ['dia', 'semana', 'lista']) {
      const c = contado(s.dono)
      await getAgendaPage(c.ctx, { visao, data: '2026-11-17' })
      // Antes: 17 consultas no dia e 47 na semana (um resumo do dia por dia). Agora são as mesmas para qualquer visão.
      // Uma delas é a lista de unidades do filtro (uma leitura só, qualquer que seja o número de dias).
      expect(c.chamadas()).toBeLessThanOrEqual(13)
      // A semana toda sai de uma leitura de cada coisa, qualquer que seja a visão.
      for (const tipo of ['appointment.findMany', 'timeBlock.findMany', 'workingHours.findMany', 'businessClosure.findMany']) expect(c.de(tipo)).toBeLessThanOrEqual(1)
    }
  })

  test('?cliente= não acrescenta etapas além do cliente e dos pets', async () => {
    const s = await semana()
    const sem = contado(s.dono)
    await getAgendaPage(sem.ctx, { data: '2026-11-17' })
    const com = contado(s.dono)
    const page = await getAgendaPage(com.ctx, { data: '2026-11-17', cliente: s.cliente.id })
    expect(page.prefillCustomer?.name).toBe('Marina')
    expect(com.chamadas() - sem.chamadas()).toBeLessThanOrEqual(3)
  })

  test('a faixa traz os sete dias com a contagem; fechado e hoje marcados', async () => {
    const s = await semana()
    await prisma.businessClosure.create({ data: { businessId: s.b.id, startDate: new Date('2026-11-19T00:00:00Z'), endDate: new Date('2026-11-19T00:00:00Z'), reason: 'Feriado' } })
    const page = await getAgendaPage(s.dono, { data: '2026-11-17' })
    expect(page.strip.map((d) => d.date)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'])
    expect(page.strip.map((d) => d.count)).toEqual([1, 1, 1, 1, 1, 0, 0])
    expect(page.strip.find((d) => d.date === '2026-11-17')?.isToday).toBe(true)
    expect(page.strip.find((d) => d.date === '2026-11-19')?.closed).toBe(true)
    expect(page.weekStart).toBe('2026-11-16')
    expect(page.weekEnd).toBe('2026-11-22')
  })
})

describe('visão semana', () => {
  test('uma coluna por dia com os atendimentos de todos, a união do expediente e a janela da semana inteira', async () => {
    const s = await semana()
    await s.marcar(s.caio.id, mn(18, 10, 30))
    const page = await getAgendaPage(s.dono, { visao: 'semana', data: '2026-11-18' })
    expect(page.weekColumns.map((c) => c.date)).toHaveLength(7)
    const quarta = page.weekColumns.find((c) => c.date === '2026-11-18')
    expect(quarta?.slips.map((x) => x.startLabel)).toEqual(['10:00', '10:30'])
    expect(quarta?.slips.map((x) => x.box.lanes)).toEqual([2, 2])
    expect(quarta?.working).toEqual([{ startMin: 540, endMin: 1080 }])
    expect(page.weekColumns.find((c) => c.date === '2026-11-21')?.working).toEqual([])
    expect(page.columns).toEqual([])
    expect(page.grid).toMatchObject({ startMin: 480, endMin: 1140 })
    expect(page.prevDate).toBe('2026-11-11')
    expect(page.nextDate).toBe('2026-11-25')
  })

  test('os detalhes existem para todo atendimento da semana, também fora do dia escolhido', async () => {
    const s = await semana()
    const page = await getAgendaPage(s.dono, { visao: 'semana', data: '2026-11-17' })
    expect(Object.keys(page.details)).toHaveLength(5)
  })
})

describe('visão lista', () => {
  test('dia: só o dia escolhido; semana: só os dias com algo, em ordem, e bloqueios à parte', async () => {
    const s = await semana()
    await s.marcar(s.caio.id, mn(17, 9))
    await createTimeBlock(s.dono, { professionalId: s.ana.id, startsAt: mn(18, 12), endsAt: mn(18, 13), reason: 'Almoço' })
    const dia = await getAgendaPage(s.dono, { visao: 'lista', data: '2026-11-17' })
    expect(dia.list.map((d) => d.date)).toEqual(['2026-11-17'])
    expect(dia.list[0]?.items.map((i) => [i.startLabel, i.professionalName, i.durationMin])).toEqual([['09:00', 'Caio', 60], ['10:00', 'Ana', 60]])
    expect(dia.list[0]?.items[0]).toMatchObject({ customerName: 'Marina', services: 'Banho', totalCents: 8000 })
    expect(dia.grid).toBeNull()
    const sem = await getAgendaPage(s.dono, { visao: 'lista', lista: 'semana', data: '2026-11-17' })
    expect(sem.list.map((d) => d.date)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'])
    expect(sem.list.find((d) => d.date === '2026-11-18')?.blocks).toEqual([expect.objectContaining({ professionalName: 'Ana', startLabel: '12:00', endLabel: '13:00', label: 'Almoço' })])
    expect(sem.prevDate).toBe('2026-11-10')
  })

  test('dia sem nada: lista vazia', async () => {
    const s = await semana()
    expect((await getAgendaPage(s.dono, { visao: 'lista', data: '2026-11-21' })).list).toEqual([])
  })

  test('a semana em grade traz também a lista da semana (no celular a semana é a lista)', async () => {
    const s = await semana()
    const grade = await getAgendaPage(s.dono, { visao: 'semana', data: '2026-11-17' })
    const lista = await getAgendaPage(s.dono, { visao: 'lista', lista: 'semana', data: '2026-11-17' })
    expect(grade.list).toEqual(lista.list)
  })
})

describe('filtro de profissionais', () => {
  test('profissionais=a,b mostra só elas; o endereço antigo profissional=id continua valendo; id desconhecido é ignorado', async () => {
    const s = await semana()
    const dois = await getAgendaPage(s.dono, { profissionais: `${s.caio.id},${s.ana.id}` })
    expect(dois.columns.map((c) => c.name)).toEqual(['Ana', 'Caio'])
    expect([...dois.selected].sort()).toEqual([s.ana.id, s.caio.id].sort())
    const antigo = await getAgendaPage(s.dono, { profissional: s.caio.id })
    expect(antigo.columns.map((c) => c.name)).toEqual(['Caio'])
    expect(antigo.selected).toEqual([s.caio.id])
    const lixo = await getAgendaPage(s.dono, { profissionais: 'nao-existe' })
    expect(lixo.selected).toEqual([])
    expect(lixo.columns).toHaveLength(2)
  })

  test('o filtro vale para a semana, a lista e a faixa', async () => {
    const s = await semana()
    await s.marcar(s.caio.id, mn(17, 14))
    const so = { profissionais: s.caio.id, data: '2026-11-17' }
    expect((await getAgendaPage(s.dono, { ...so, visao: 'semana' })).weekColumns.flatMap((c) => c.slips)).toHaveLength(1)
    expect((await getAgendaPage(s.dono, { ...so, visao: 'lista' })).list[0]?.items.map((i) => i.professionalName)).toEqual(['Caio'])
    expect((await getAgendaPage(s.dono, so)).strip.map((d) => d.count)).toEqual([0, 1, 0, 0, 0, 0, 0])
  })

  test('cada profissional tem uma cor estável, que não muda com o filtro', async () => {
    const s = await semana()
    const todos = await getAgendaPage(s.dono, {})
    const so = await getAgendaPage(s.dono, { profissionais: s.caio.id })
    const cor = (p: Awaited<ReturnType<typeof getAgendaPage>>, id: string) => p.professionals.find((x) => x.id === id)?.colorIndex
    expect(cor(todos, s.ana.id)).not.toBe(cor(todos, s.caio.id))
    expect(cor(so, s.caio.id)).toBe(cor(todos, s.caio.id))
    expect(todos.columns.find((c) => c.id === s.caio.id)?.colorIndex).toBe(cor(todos, s.caio.id))
  })
})

describe('cancelados', () => {
  test('escondidos por padrão; com cancelados=1 aparecem atrás, na largura toda, e não entram na contagem', async () => {
    const s = await semana()
    const c = await s.marcar(s.ana.id, mn(17, 10), 'CANCELED')
    const sem = await getAgendaPage(s.dono, { data: '2026-11-17' })
    expect(sem.showCanceled).toBe(false)
    expect(sem.columns[0]?.slips.map((x) => x.id)).not.toContain(c.id)
    const com = await getAgendaPage(s.dono, { data: '2026-11-17', cancelados: '1' })
    expect(com.showCanceled).toBe(true)
    const cancelado = com.columns[0]?.slips.find((x) => x.id === c.id)
    const vivo = com.columns[0]?.slips.find((x) => x.id !== c.id)
    expect(cancelado?.box).toMatchObject({ lane: 0, lanes: 1 })
    expect(vivo?.box).toMatchObject({ lane: 0, lanes: 1 })
    expect(com.strip.find((d) => d.date === '2026-11-17')?.count).toBe(1)
    expect(com.summary.booked).toBe(1)
    expect(com.details[c.id]?.status).toBe('CANCELED')
  })
})

describe('resumo', () => {
  test('marcados, concluídos, livres no passo da grade e bloqueios do dia', async () => {
    const s = await semana()
    await s.marcar(s.ana.id, mn(17, 11), 'COMPLETED')
    await createTimeBlock(s.dono, { professionalId: s.caio.id, startsAt: mn(17, 15), endsAt: mn(17, 16), reason: 'Médico' })
    const page = await getAgendaPage(s.dono, { data: '2026-11-17' })
    expect(page.step).toBe(15)
    expect(page.summary).toMatchObject({ booked: 2, completed: 1, blocks: 1 })
    // Agora são 08:00. Ana: 9–18 menos 10–11 e 11–12 = 9–10 e 12–18 (1 + 6 h); Caio: 9–18 menos 15–16 = 8 h. Em passos de 15 min.
    expect(page.summary.free).toBe((1 + 6 + 8) * 4)
  })

  test('o passo da conta muda a contagem de livres e vem na página', async () => {
    const s = await semana()
    await prisma.businessSettings.update({ where: { businessId: s.b.id }, data: { slotStepMin: 60 } })
    const page = await getAgendaPage(s.dono, { data: '2026-11-18' })
    expect(page.step).toBe(60)
    // Quarta: Ana tem 10–11 ocupado (9–10 e 11–18 livres = 8 h) e Caio 9 h.
    expect(page.summary.free).toBe(8 + 9)
  })

  test('na semana e na lista da semana o resumo soma os sete dias', async () => {
    const s = await semana()
    const sem = await getAgendaPage(s.dono, { visao: 'semana', data: '2026-11-17' })
    const lista = await getAgendaPage(s.dono, { visao: 'lista', lista: 'semana', data: '2026-11-17' })
    expect(sem.summary.booked).toBe(5)
    expect(lista.summary).toEqual(sem.summary)
  })
})

describe('janela da grade', () => {
  test('sem expediente nem atendimento: padrão das 09:00 às 20:00', async () => {
    const b = await makeBusiness({ timezone: MANAUS })
    await makeProfessional(b.id, { name: 'Ana', displayOrder: 1 })
    const dono = await ctxWithRole(b, 'OWNER', { now: mn(17, 8) })
    const page = await getAgendaPage(dono, { data: '2026-11-17' })
    expect(page.grid).toMatchObject({ startMin: 540, endMin: 1200 })
    expect(page.grid?.hours.map((h) => h.label)).toEqual(['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00'])
  })

  test('expediente e atendimento fora dele, com 1 h de folga e horas cheias', async () => {
    const s = await semana()
    await s.marcar(s.ana.id, mn(17, 19, 30))
    const page = await getAgendaPage(s.dono, { data: '2026-11-17' })
    expect(page.grid).toMatchObject({ startMin: 480, endMin: 1320 })
  })

  test('expediente curto abre para o mínimo de 8 horas', async () => {
    const b = await makeBusiness({ timezone: MANAUS })
    const p = await makeProfessional(b.id, { name: 'Ana' })
    await makeWorkingHours(b.id, p.id, 'TUESDAY', [{ startMin: 600, endMin: 720 }])
    const dono = await ctxWithRole(b, 'OWNER', { now: mn(17, 8) })
    const grid = (await getAgendaPage(dono, { data: '2026-11-17' })).grid
    expect(grid && grid.endMin - grid.startMin).toBe(480)
  })

  test('colunas trazem o expediente do dia e o bloqueio com id e motivo', async () => {
    const s = await semana()
    const b = await createTimeBlock(s.dono, { professionalId: s.ana.id, startsAt: mn(17, 12), endsAt: mn(17, 13), reason: 'Almoço' })
    const page = await getAgendaPage(s.dono, { data: '2026-11-17' })
    expect(page.columns[0]?.working).toEqual(EXPEDIENTE)
    expect(page.columns[0]?.blocks).toEqual([expect.objectContaining({ id: b.id, professionalId: s.ana.id, label: 'Almoço' })])
  })
})

describe('escopo do profissional', () => {
  async function comoAna() {
    const s = await semana()
    await s.marcar(s.caio.id, mn(17, 11))
    await createTimeBlock(s.dono, { professionalId: s.caio.id, startsAt: mn(17, 15), endsAt: mn(17, 16), reason: 'Segredo' })
    const ctx = await ctxWithRole(s.b, 'PROFESSIONAL', { now: mn(17, 8) })
    await prisma.professional.update({ where: { id: s.ana.id }, data: { membershipId: memberOfCtx(ctx) } })
    return { s, ctx }
  }
  const memberOfCtx = (ctx: TenantContext): string => (ctx.actor.kind === 'member' ? ctx.actor.membershipId : '')

  test('só a própria coluna, em qualquer visão e mesmo pedindo outro profissional', async () => {
    const { s, ctx } = await comoAna()
    for (const visao of ['dia', 'semana', 'lista']) {
      const page = await getAgendaPage(ctx, { visao, lista: 'semana', data: '2026-11-17', profissionais: `${s.caio.id},${s.ana.id}`, profissional: s.caio.id })
      expect(page.scope).toBe('own')
      expect(page.selected).toEqual([s.ana.id])
      expect(page.professionals.map((p) => p.id)).toEqual([s.ana.id])
      expect(page.columns.map((c) => c.id)).toEqual(visao === 'dia' ? [s.ana.id] : [])
      expect(Object.values(page.details).every((d) => d.professional.id === s.ana.id)).toBe(true)
      expect(page.list.flatMap((d) => [...d.items, ...d.blocks]).every((x) => x.professionalId === s.ana.id)).toBe(true)
      expect(page.weekColumns.flatMap((c) => [...c.slips, ...c.blocks]).every((x) => x.professionalId === s.ana.id)).toBe(true)
    }
    expect((await getAgendaPage(ctx, { data: '2026-11-17' })).strip.map((d) => d.count)).toEqual([1, 1, 1, 1, 1, 0, 0])
  })

  test('sem ficha ligada ao acesso não há agenda e nada é lido da semana', async () => {
    const s = await semana()
    const ctx = await ctxWithRole(s.b, 'PROFESSIONAL', { now: mn(17, 8) })
    const page = await getAgendaPage(ctx, { data: '2026-11-17' })
    expect(page.unlinked).toBe(true)
    expect(page.columns).toEqual([])
    expect(page.details).toEqual({})
    expect(page.strip).toEqual([])
  })
})

describe('cliente para marcar', () => {
  test('?cliente= entrega o cliente com os pets; id de outra conta ou desconhecido vira nulo', async () => {
    const s = await semana()
    const rex = await makePet(s.b.id, s.cliente.id, { name: 'Rex', species: 'DOG', size: 'MEDIUM' })
    const page = await getAgendaPage(s.dono, { cliente: s.cliente.id })
    expect(page.prefillCustomer).toMatchObject({ id: s.cliente.id, name: 'Marina' })
    if (page.niche !== null) expect(page.prefillCustomer?.pets.map((p) => p.id)).toEqual([rex.id])
    const outra = await makeBusiness()
    const alheio = await makeCustomer(outra.id, { name: 'Alheio' })
    expect((await getAgendaPage(s.dono, { cliente: alheio.id })).prefillCustomer).toBeNull()
    expect((await getAgendaPage(s.dono, { cliente: 'xx' })).prefillCustomer).toBeNull()
    expect((await getAgendaPage(s.dono, {})).prefillCustomer).toBeNull()
  })
})

describe('bloqueio de vários dias e concluir', () => {
  test('o bloqueio traz o período inteiro em cada dia e conta uma vez no resumo', async () => {
    const s = await semana()
    await createTimeBlock(s.dono, { professionalId: s.ana.id, startsAt: mn(17, 15), endsAt: mn(19, 10), reason: 'Férias' })
    const page = await getAgendaPage(s.dono, { visao: 'semana', data: '2026-11-18' })
    const blocos = page.weekColumns.flatMap((c) => c.blocks)
    expect(blocos).toHaveLength(3)
    for (const b of blocos) expect(b.real).toEqual({ startDate: '2026-11-17', startTime: '15:00', endDate: '2026-11-19', endTime: '10:00' })
    expect(page.summary.blocks).toBe(1)
  })

  test('um bloqueio até a meia-noite termina às 24:00 do mesmo dia', async () => {
    const s = await semana()
    await createTimeBlock(s.dono, { professionalId: s.ana.id, startsAt: mn(17, 20), endsAt: mn(18, 0), reason: 'Noite' })
    const page = await getAgendaPage(s.dono, { data: '2026-11-17' })
    expect(page.columns.flatMap((c) => c.blocks)[0]?.real).toEqual({ startDate: '2026-11-17', startTime: '20:00', endDate: '2026-11-17', endTime: '24:00' })
  })

  test('canFinish só depois do início e só para confirmado', async () => {
    const s = await semana()
    const passado = await s.marcar(s.ana.id, mn(17, 7), 'CONFIRMED')
    const futuro = await s.marcar(s.ana.id, mn(17, 15), 'CONFIRMED')
    const pendente = await s.marcar(s.caio.id, mn(17, 6), 'PENDING')
    const page = await getAgendaPage(s.dono, { visao: 'lista', data: '2026-11-17' })
    expect([passado, futuro, pendente].map((a) => page.details[a.id]?.canFinish)).toEqual([true, false, false])
    expect(page.list[0]?.items.map((i) => [i.id, i.canFinish]).filter(([id]) => id === passado.id || id === futuro.id)).toEqual([[passado.id, true], [futuro.id, false]])
  })

  test('a visão dia só leva os detalhes do próprio dia', async () => {
    const s = await semana()
    const page = await getAgendaPage(s.dono, { data: '2026-11-17' })
    expect(Object.keys(page.details)).toHaveLength(1)
  })

  test('a cor do profissional não muda com o filtro nem com os cancelados', async () => {
    const s = await semana()
    const todos = await getAgendaPage(s.dono, { data: '2026-11-17' })
    const filtrado = await getAgendaPage(s.dono, { data: '2026-11-17', profissionais: s.caio.id, cancelados: '1' })
    const cor = (p: typeof todos, id: string) => p.professionals.find((x) => x.id === id)?.colorIndex
    expect(cor(filtrado, s.caio.id)).toBe(cor(todos, s.caio.id))
  })
})
