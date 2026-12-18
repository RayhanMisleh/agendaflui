import type { TenantContext } from '@/server/auth/actor'
import { DomainError, parse, z } from '@/server/domain/errors'
import { isCustomer } from '@/server/domain/input'
import { isClosedOn, listClosures } from '@/server/domain/settings/closures'
import { getSchedulingRules, type SchedulingRules } from '@/server/domain/settings/scheduling-rules'
import { actorKind, invalidTransition, loadForActor, staffScope } from '@/server/domain/scheduling/appointment-view'
import { assertCustomerWindow } from '@/server/domain/scheduling/change-window'
import { ACTIVE_STATUSES, OPEN_STATUSES } from '@/server/domain/scheduling/status'
import { computeSlots, type Interval, type WorkingRange } from '@/server/domain/scheduling/slots'
import { toServiceView, type ServiceView } from '@/server/domain/catalog/services'
import { isServiceOffered, priceFor } from '@/server/domain/catalog/pricing'
import { getNicheSettings } from '@/server/domain/settings/niche-settings'
import { resolveBookingUnit } from '@/server/domain/units/units'
import { variantDef, variantOfPet } from '@/server/niches'
import type { PriceVariant } from '@/server/db/generated/client'
import type { TenantClient, TenantTx } from '@/server/db/tenant'
import {
  addDays,
  addMinutes,
  compareLocalDates,
  formatTimeDistinct,
  isLocalDate,
  localDayRange,
  todayIn,
  weekdayOf,
  type Weekday,
} from '@/server/time'

/** `label` é o horário local pronto; pode repetir-se na hora repetida do horário de verão, e então traz "(1ª vez)" ou "(2ª vez)". */
export type SlotView = { startsAt: Date; label: string; professionalIds: string[] }
export type AvailabilityView = { date: string; durationMin: number; totalCents: number; slots: SlotView[] }
export type DayOccupancy = { workingRanges: WorkingRange[]; busy: Interval[]; blocked: Interval[] }

const MAX_SERVICES = 10
const MAX_TOTAL_MIN = 720
const STAFF_WINDOW_DAYS = 365

type Db = TenantClient | TenantTx

const localDate = z.string().refine(isLocalDate, 'Use uma data válida no formato AAAA-MM-DD.')
const uuid = z.uuid()

function invalidServices(message: string): DomainError {
  return new DomainError('validation', message, { fields: { serviceIds: message } })
}

const serviceIdsSchema = z.object({
  serviceIds: z
    .array(z.string())
    .min(1, 'Escolha pelo menos um serviço.')
    .max(MAX_SERVICES, `Escolha no máximo ${MAX_SERVICES} serviços por atendimento.`)
    .refine(
      (ids) => ids.every((id) => uuid.safeParse(id).success),
      'Um dos serviços escolhidos não é válido. Escolha de novo.',
    )
    .refine((ids) => new Set(ids).size === ids.length, 'Há serviços repetidos na lista. Escolha cada serviço uma vez.'),
})

/** O serviço já com preço e tempo da variante do pet (ou os únicos) e a variante atendida. */
export type ResolvedItem = ServiceView & { variant: PriceVariant | null }

/**
 * Valida a lista e devolve os serviços na ordem pedida, com duração e total somados. Com `pricing.variant` (o animal e
 * o porte do pet), cada serviço é conferido pela regra única de elegibilidade e vem com o preço e o tempo da variante.
 */
export async function resolveServices(
  ctx: TenantContext,
  serviceIds: string[],
  db: Db = ctx.db,
  pricing: { variant: PriceVariant | null } = { variant: null },
): Promise<{ items: ResolvedItem[]; durationMin: number; totalCents: number }> {
  const ids = parse(serviceIdsSchema, { serviceIds }).serviceIds
  const { variant } = pricing

  const rows = await db.service.findMany({
    where: { id: { in: ids }, active: true, archivedAt: null },
    include: { prices: true },
  })
  const byId = new Map(rows.map((row) => [row.id, row]))
  const customer = isCustomer(ctx)
  const servesCats = variant === 'CAT' ? (await getNicheSettings(ctx, db)).options.servesCats : false
  const items: ResolvedItem[] = []
  for (const id of ids) {
    const row = byId.get(id)
    if (!row) throw invalidServices('Um dos serviços não está disponível. Escolha outro e tente de novo.')
    const view = toServiceView(row, row.prices)
    if (variant === 'CAT' && customer && !servesCats) {
      throw new DomainError('conflict', 'A loja não atende gatos no momento.', { reason: 'not_offered' })
    }
    if (!isServiceOffered(view, variant, { who: customer ? 'customer' : 'staff', servesCats })) {
      if (variant === null) throw invalidServices(`Escolha o pet para ver o preço de ${view.name}.`)
      const message = `${view.name} não é feito para ${variantDef(variant).label}.`
      throw new DomainError('validation', message, { reason: 'not_offered', fields: { serviceIds: message } })
    }
    const price = priceFor(view, variant)
    if (price === null) throw invalidServices(`Escolha o pet para ver o preço de ${view.name}.`)
    items.push({ ...view, ...price, variant })
  }

  const durationMin = items.reduce((sum, item) => sum + item.durationMin, 0)
  if (durationMin > MAX_TOTAL_MIN) {
    throw invalidServices(`Os serviços somam mais de ${MAX_TOTAL_MIN / 60} horas. Escolha menos serviços.`)
  }

  if (isCustomer(ctx) && items.some((item) => item.clubOnly)) {
    // O visitante (sem login) é tratado como cliente comum, sem clube.
    const customer =
      ctx.actor.kind === 'customer'
        ? await db.customer.findFirst({
            where: { id: ctx.actor.customerId, archivedAt: null, anonymizedAt: null },
            select: { isClubMember: true },
          })
        : { isClubMember: false }
    if (!customer) {
      throw new DomainError('forbidden', 'Seu cadastro não está ativo. Fale com o estabelecimento.', {
        reason: 'customer_inactive',
      })
    }
    if (!customer.isClubMember) {
      throw new DomainError('forbidden', 'Um dos serviços é exclusivo do clube. Escolha outro serviço.', {
        reason: 'club_only',
      })
    }
  }

  return { items, durationMin, totalCents: items.reduce((sum, item) => sum + item.priceCents, 0) }
}

const occupancySchema = z.object({
  professionalIds: z.array(z.uuid('Escolha profissionais válidos.')),
  date: localDate,
  bufferMin: z.number().int().min(0),
  ignoreAppointmentId: z.uuid('Agendamento inválido.').optional(),
})

type RangeRows = {
  hours: { professionalId: string; weekday: Weekday; startMin: number; endMin: number }[]
  appointments: { professionalId: string; startsAt: Date; endsAt: Date }[]
  blocks: { professionalId: string; startsAt: Date; endsAt: Date }[]
}

/**
 * Carrega, com uma consulta por tabela, o expediente (dos dias da semana presentes), os agendamentos ativos
 * e os bloqueios dos profissionais nos dias locais dados (já validados, em ordem). Os agendamentos entram
 * com margem de `bufferMin` para a folga funcionar na borda dos dias. É a única regra de "o que ocupa".
 */
async function loadRangeRows(
  ctx: TenantContext,
  q: { professionalIds: string[]; dates: string[]; bufferMin: number; ignoreAppointmentId?: string },
  db: Db,
): Promise<RangeRows> {
  const first = q.dates[0]
  const last = q.dates[q.dates.length - 1]
  if (q.professionalIds.length === 0 || first === undefined || last === undefined) {
    return { hours: [], appointments: [], blocks: [] }
  }
  const start = localDayRange(first, ctx.timeZone).start
  const end = localDayRange(last, ctx.timeZone).end
  // Em sequência: dentro de uma transação, o cliente do banco atende uma consulta por vez.
  const hours = await db.workingHours.findMany({
    where: { professionalId: { in: q.professionalIds }, weekday: { in: [...new Set(q.dates.map(weekdayOf))] } },
    orderBy: [{ startMin: 'asc' }, { id: 'asc' }],
  })
  const appointments = await db.appointment.findMany({
    where: {
      professionalId: { in: q.professionalIds },
      status: { in: [...ACTIVE_STATUSES] },
      startsAt: { lt: addMinutes(end, q.bufferMin) },
      endsAt: { gt: addMinutes(start, -q.bufferMin) },
      ...(q.ignoreAppointmentId ? { id: { not: q.ignoreAppointmentId } } : {}),
    },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  })
  const blocks = await db.timeBlock.findMany({
    where: {
      professionalId: { in: q.professionalIds },
      startsAt: { lt: end },
      endsAt: { gt: start },
    },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  })
  return { hours, appointments, blocks }
}

/** Recorta o que `loadRangeRows` trouxe para um dia local. */
function dayOccupancyFrom(
  ctx: TenantContext,
  rows: RangeRows,
  professionalIds: string[],
  date: string,
  bufferMin: number,
): Map<string, DayOccupancy> {
  const result = new Map<string, DayOccupancy>()
  for (const id of professionalIds) result.set(id, { workingRanges: [], busy: [], blocked: [] })
  const day = localDayRange(date, ctx.timeZone)
  const weekday = weekdayOf(date)
  const busyFrom = addMinutes(day.start, -bufferMin)
  const busyTo = addMinutes(day.end, bufferMin)
  for (const h of rows.hours) {
    if (h.weekday === weekday) result.get(h.professionalId)?.workingRanges.push({ startMin: h.startMin, endMin: h.endMin })
  }
  for (const a of rows.appointments) {
    if (a.startsAt < busyTo && a.endsAt > busyFrom) result.get(a.professionalId)?.busy.push({ start: a.startsAt, end: a.endsAt })
  }
  for (const b of rows.blocks) {
    if (b.startsAt < day.end && b.endsAt > day.start) result.get(b.professionalId)?.blocked.push({ start: b.startsAt, end: b.endsAt })
  }
  return result
}

/**
 * Expediente, agendamentos ativos e bloqueios de cada profissional no dia local, com uma consulta por tabela.
 * Os agendamentos são carregados com margem de `bufferMin` para a folga funcionar na borda do dia.
 */
export async function loadDayOccupancy(
  ctx: TenantContext,
  q: { professionalIds: string[]; date: string; bufferMin: number; ignoreAppointmentId?: string },
  db: Db = ctx.db,
): Promise<Map<string, DayOccupancy>> {
  const { professionalIds, date, bufferMin, ignoreAppointmentId } = parse(occupancySchema, q)
  const rows = await loadRangeRows(
    ctx,
    { professionalIds, dates: [date], bufferMin, ...(ignoreAppointmentId ? { ignoreAppointmentId } : {}) },
    db,
  )
  return dayOccupancyFrom(ctx, rows, professionalIds, date, bufferMin)
}

const availabilitySchema = z.object({
  date: localDate,
  professionalId: z.string().nullish(),
  petId: z.string().nullish(),
  durationMin: z
    .number()
    .int('Use de 5 a 720 minutos.')
    .min(5, 'Use de 5 a 720 minutos.')
    .max(MAX_TOTAL_MIN, 'Use de 5 a 720 minutos.')
    .optional(),
})

/** A variante do pet da consulta: o cliente só consulta com pet próprio; a equipe, com qualquer pet ativo. */
async function variantOfQuery(ctx: TenantContext, petId: string | null | undefined): Promise<PriceVariant | null> {
  if (petId === undefined || petId === null) return null
  const recusa = () => new DomainError('validation', 'Escolha um pet deste cliente.', { fields: { petId: 'Escolha um pet deste cliente.' } })
  if (!uuid.safeParse(petId).success) throw recusa()
  const dono = ctx.actor.kind === 'customer' ? { customerId: ctx.actor.customerId } : {}
  if (isCustomer(ctx) && ctx.actor.kind !== 'customer') throw new DomainError('forbidden', 'Entre na sua conta para ver os horários do seu pet.')
  const pet = await ctx.db.pet.findFirst({ where: { id: petId, archivedAt: null, ...dono } })
  if (!pet) throw recusa()
  return variantOfPet(pet)
}

function invalidProfessional(): DomainError {
  const message = 'Este profissional não está disponível para esses serviços.'
  return new DomainError('validation', message, { fields: { professionalId: message } })
}

export type Candidate = { id: string; displayOrder: number }

/**
 * Profissionais ativos que fazem todos os serviços, na ordem de exibição. `serviceIds` já validados. Com `unitId`, só os que
 * atendem na unidade (os sem nenhuma unidade ligada atendem em todas).
 */
export async function listCandidates(ctx: TenantContext, serviceIds: string[], db: Db = ctx.db, unitId: string | null = null): Promise<Candidate[]> {
  return db.professional.findMany({
    where: {
      active: true,
      archivedAt: null,
      AND: serviceIds.map((serviceId) => ({ services: { some: { serviceId } } })),
      ...(unitId === null ? {} : { OR: [{ units: { none: {} } }, { units: { some: { unitId } } }] }),
    },
    orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    select: { id: true, displayOrder: true },
  })
}

export type FreeStart = { startsAt: Date; professionalIds: string[] }

/**
 * Inícios livres do dia a partir da ocupação já carregada: antecedência e alcance (só para o cliente do
 * app), grade e folga. A mesma conta serve à consulta do dia, à marcação e à lista de dias livres.
 */
function startsFromOccupancy(
  ctx: TenantContext,
  i: { date: string; durationMin: number; professionalIds: string[]; rules: SchedulingRules },
  occupancy: Map<string, DayOccupancy>,
): Map<number, FreeStart> {
  const starts = new Map<number, FreeStart>()
  const { date, rules } = i
  const now = ctx.clock()
  const today = todayIn(ctx.timeZone, now)
  const customer = isCustomer(ctx)
  const notBefore = customer ? addMinutes(now, rules.minLeadMin) : now
  const notAfter = customer
    ? localDayRange(addDays(today, rules.maxAdvanceDays), ctx.timeZone).end
    : addMinutes(now, STAFF_WINDOW_DAYS * 24 * 60)

  for (const id of i.professionalIds) {
    const o = occupancy.get(id)
    if (!o) continue
    const free = computeSlots({
      date,
      timeZone: ctx.timeZone,
      workingRanges: o.workingRanges,
      busy: o.busy,
      blocked: o.blocked,
      durationMin: i.durationMin,
      stepMin: rules.slotStepMin,
      bufferMin: rules.bufferMin,
      notBefore,
      notAfter,
    })
    for (const startsAt of free) {
      const entry = starts.get(startsAt.getTime())
      if (entry) entry.professionalIds.push(id)
      else starts.set(startsAt.getTime(), { startsAt, professionalIds: [id] })
    }
  }
  return starts
}

/**
 * Inícios livres do dia local para a duração dada, por instante (milissegundos), com os profissionais
 * livres em cada um (na ordem de `professionalIds`). Aplica fechamento, antecedência e alcance (só para
 * o cliente do app) e a folga. A mesma conta serve à consulta e à marcação.
 */
export async function computeFreeStarts(
  ctx: TenantContext,
  i: {
    date: string
    durationMin: number
    professionalIds: string[]
    rules: SchedulingRules
    ignoreAppointmentId?: string
  },
  db: Db = ctx.db,
): Promise<Map<number, FreeStart>> {
  const { date, rules } = i
  const today = todayIn(ctx.timeZone, ctx.clock())
  if (i.professionalIds.length === 0 || compareLocalDates(date, today) < 0) return new Map()
  if (await isClosedOn(ctx, date, db)) return new Map()

  const occupancy = await loadDayOccupancy(
    ctx,
    {
      professionalIds: i.professionalIds,
      date,
      bufferMin: rules.bufferMin,
      ...(i.ignoreAppointmentId ? { ignoreAppointmentId: i.ignoreAppointmentId } : {}),
    },
    db,
  )
  return startsFromOccupancy(ctx, { date, durationMin: i.durationMin, professionalIds: i.professionalIds, rules }, occupancy)
}

/** Profissionais que fazem todos os serviços; com `professionalId`, só ele (ou erro de validação). */
async function chooseProfessionals(ctx: TenantContext, serviceIds: string[], professionalId?: string | null, unitId: string | null = null): Promise<string[]> {
  const candidates = (await listCandidates(ctx, serviceIds, ctx.db, unitId)).map((p) => p.id)
  if (!professionalId) return candidates
  if (!candidates.includes(professionalId)) throw invalidProfessional()
  return [professionalId]
}

/**
 * Remarcar: o agendamento que está sendo movido. O cliente só passa um agendamento próprio, aberto e dentro do prazo; a
 * equipe, um do seu escopo. A mesma checagem da própria remarcação, para a lista de horários não prometer o que ela recusaria.
 */
async function reschedulingOf(
  ctx: TenantContext,
  id: string,
): Promise<{ id: string; serviceIds: string[]; petId: string | null; unitId: string | null; durationMin: number; totalCents: number }> {
  const who = actorKind(ctx)
  const row = await loadForActor(ctx, ctx.db, id, who, await staffScope(ctx, who))
  if (!OPEN_STATUSES.includes(row.status)) throw invalidTransition('Só dá para remarcar agendamentos pendentes ou confirmados.')
  if (who === 'customer') assertCustomerWindow(ctx, await getSchedulingRules(ctx), row.startsAt, 'remarcar')
  return { id: row.id, serviceIds: row.items.map((item) => item.serviceId), petId: row.petId, unitId: row.unitId, durationMin: row.totalDurationMin, totalCents: row.totalCents }
}

/**
 * Inícios livres no dia local para os serviços escolhidos; cada início traz os profissionais livres nele. Com `rescheduling`
 * (id de um agendamento), os serviços vêm dele quando não enviados e o horário dele deixa de ocupar a agenda (os demais,
 * inclusive encaixes, continuam ocupando).
 */
export async function getAvailability(
  ctx: TenantContext,
  q: {
    date: string
    serviceIds?: string[]
    professionalId?: string | null
    petId?: string | null
    durationMin?: number
    rescheduling?: string | null
    /** Em conta de várias unidades é obrigatória (ao remarcar vale a do agendamento); numa unidade só, é ignorada. */
    unitId?: string | null
  },
): Promise<AvailabilityView> {
  const { date, professionalId, petId: askedPet, durationMin: asked } = parse(availabilitySchema, {
    date: q.date,
    professionalId: q.professionalId,
    petId: q.petId,
    durationMin: q.durationMin,
  })
  if (asked !== undefined && isCustomer(ctx)) {
    throw new DomainError('forbidden', 'A duração é definida pelos serviços.')
  }
  const moving = q.rescheduling ? await reschedulingOf(ctx, q.rescheduling) : null
  const serviceIds = q.serviceIds ?? moving?.serviceIds ?? []
  // Remarcar sem serviços novos: vale o que foi combinado (tempo e valor gravados), como na própria remarcação.
  const snapshot = moving !== null && q.serviceIds === undefined ? moving : null
  let durationMin: number
  let totalCents: number
  if (snapshot) {
    durationMin = asked ?? snapshot.durationMin
    totalCents = snapshot.totalCents
  } else {
    const variant = await variantOfQuery(ctx, askedPet ?? moving?.petId ?? null)
    const resolved = await resolveServices(ctx, serviceIds, ctx.db, { variant })
    durationMin = asked ?? resolved.durationMin
    totalCents = resolved.totalCents
  }
  const view = (slots: SlotView[]): AvailabilityView => ({ date, durationMin, totalCents, slots })

  const unitId = moving ? moving.unitId : await resolveBookingUnit(ctx, ctx.db, q.unitId)
  const chosen = await chooseProfessionals(ctx, serviceIds, professionalId, unitId)

  const rules = await getSchedulingRules(ctx)
  const starts = await computeFreeStarts(ctx, { date, durationMin, professionalIds: chosen, rules, ...(moving ? { ignoreAppointmentId: moving.id } : {}) })
  return view(
    [...starts.values()]
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((s) => ({ startsAt: s.startsAt, label: formatTimeDistinct(s.startsAt, ctx.timeZone), professionalIds: s.professionalIds })),
  )
}

export const MAX_AVAILABLE_DAYS = 31

const daysSchema = z.object({ from: localDate, to: localDate, professionalId: z.string().nullish(), petId: z.string().nullish() })

export type AvailableDay = { date: string; weekday: Weekday; available: boolean }

/**
 * Para cada dia local do intervalo (até 31 dias), se há pelo menos um início livre para os serviços
 * escolhidos. A ocupação e os fechamentos do intervalo inteiro são carregados de uma vez: o número de
 * consultas não depende da quantidade de dias.
 */
type DaysQuery = {
  from: string
  to: string
  serviceIds?: string[]
  professionalId?: string | null
  petId?: string | null
  rescheduling?: string | null
  /** Como em `getAvailability`. */
  unitId?: string | null
}

export async function listAvailableDays(ctx: TenantContext, q: DaysQuery): Promise<AvailableDay[]> {
  return (await freeStartsByDay(ctx, q)).map(({ date, weekday, starts }) => ({ date, weekday, available: starts.size > 0 }))
}

export type AvailableDayWithSlots = AvailableDay & { slots: { startsAt: Date; label: string }[] }

/**
 * Como `listAvailableDays`, e cada dia já traz os inícios livres (instante e rótulo local, como em `getAvailability`). A tela
 * do cliente lê o intervalo inteiro numa chamada e troca de dia sem ir ao servidor.
 */
export async function listAvailableDaysWithSlots(ctx: TenantContext, q: DaysQuery): Promise<AvailableDayWithSlots[]> {
  return (await freeStartsByDay(ctx, q)).map(({ date, weekday, starts }) => ({
    date,
    weekday,
    available: starts.size > 0,
    slots: [...starts.values()]
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((s) => ({ startsAt: s.startsAt, label: formatTimeDistinct(s.startsAt, ctx.timeZone) })),
  }))
}

async function freeStartsByDay(ctx: TenantContext, q: DaysQuery): Promise<{ date: string; weekday: Weekday; starts: Map<number, FreeStart> }[]> {
  const { from, to, professionalId, petId } = parse(daysSchema, { from: q.from, to: q.to, professionalId: q.professionalId, petId: q.petId })
  const dates: string[] = []
  for (let date = from; compareLocalDates(date, to) <= 0 && dates.length <= MAX_AVAILABLE_DAYS; date = addDays(date, 1)) {
    dates.push(date)
  }
  if (dates.length === 0) {
    const message = 'A data final não pode ser anterior à inicial.'
    throw new DomainError('validation', message, { fields: { to: message } })
  }
  if (dates.length > MAX_AVAILABLE_DAYS) {
    const message = `Peça no máximo ${MAX_AVAILABLE_DAYS} dias por vez.`
    throw new DomainError('validation', message, { fields: { to: message } })
  }
  const moving = q.rescheduling ? await reschedulingOf(ctx, q.rescheduling) : null
  const serviceIds = q.serviceIds ?? moving?.serviceIds ?? []
  let durationMin: number
  if (moving !== null && q.serviceIds === undefined) {
    durationMin = moving.durationMin
  } else {
    const variant = await variantOfQuery(ctx, petId ?? moving?.petId ?? null)
    durationMin = (await resolveServices(ctx, serviceIds, ctx.db, { variant })).durationMin
  }
  const unitId = moving ? moving.unitId : await resolveBookingUnit(ctx, ctx.db, q.unitId)
  const chosen = await chooseProfessionals(ctx, serviceIds, professionalId, unitId)

  const rules = await getSchedulingRules(ctx)
  const today = todayIn(ctx.timeZone, ctx.clock())
  const closures = await listClosures(ctx, { from, to })
  const closed = (date: string): boolean =>
    closures.some((c) => compareLocalDates(c.startDate, date) <= 0 && compareLocalDates(c.endDate, date) >= 0)
  const rows = await loadRangeRows(ctx, { professionalIds: chosen, dates, bufferMin: rules.bufferMin, ...(moving ? { ignoreAppointmentId: moving.id } : {}) }, ctx.db)

  return dates.map((date) => {
    const weekday = weekdayOf(date)
    if (chosen.length === 0 || compareLocalDates(date, today) < 0 || closed(date)) {
      return { date, weekday, starts: new Map<number, FreeStart>() }
    }
    const occupancy = dayOccupancyFrom(ctx, rows, chosen, date, rules.bufferMin)
    return { date, weekday, starts: startsFromOccupancy(ctx, { date, durationMin, professionalIds: chosen, rules }, occupancy) }
  })
}
