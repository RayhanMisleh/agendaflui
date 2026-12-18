import type { TenantContext } from '@/server/auth/actor'
import { can } from '@/server/auth/capabilities'
import type { AppointmentStatus, PriceVariant } from '@/server/db/generated/client'
import { getCustomer } from '@/server/domain/customers/customers'
import { listServices } from '@/server/domain/catalog/services'
import { authorize, DomainError } from '@/server/domain/errors'
import { listPets } from '@/server/domain/pets/pets'
import { getAgenda, type AgendaDay } from '@/server/domain/scheduling/agenda'
import { actorKind, staffScope, type AppointmentView } from '@/server/domain/scheduling/appointment-view'
import {
  dayWindow,
  freeGaps,
  fullBox,
  layoutDay,
  minutesOfSpan,
  type MinuteRange,
  type SlipBox,
} from '@/server/domain/scheduling/agenda-layout'
import { ACTIVE_STATUSES, OPEN_STATUSES } from '@/server/domain/scheduling/status'
import { getNicheSettings } from '@/server/domain/settings/niche-settings'
import { getSchedulingRules } from '@/server/domain/settings/scheduling-rules'
import { listProfessionals } from '@/server/domain/team/professionals'
import { listUnits, type UnitBrief, type UnitView } from '@/server/domain/units/units'
import {
  addDays,
  compareLocalDates,
  isLocalDate,
  isoWeekRange,
  localDayRange,
  localParts,
  minuteLabel,
  minuteOfDay,
  parseMinuteLabel,
  todayIn,
  toIsoInstant,
  weekdayOf,
  type Weekday,
} from '@/server/time'

/*
 * Tudo o que a página da agenda mostra, pronto para a tela. A URL define a visão (`visao` dia|semana|lista, `data`,
 * `profissionais`, `cancelados`, `lista`), "hoje" vem do relógio da conta, e cada horário chega como rótulo local mais a
 * posição em minutos desde o começo da janela da grade. A semana (seg a dom) é lida de uma vez com `getAgenda` e dela saem o
 * dia, a semana, a lista, a faixa e o resumo. A tela não converte fuso, não decide permissão nem conflito.
 */

export type AgendaQuery = {
  visao?: string | undefined
  data?: string | undefined
  /** `id1,id2`; sem nada, todos. */
  profissionais?: string | undefined
  /** O pedido de um só (endereço antigo). */
  profissional?: string | undefined
  /** `1` mostra os cancelados. */
  cancelados?: string | undefined
  /** Na visão lista: `dia` (padrão) ou `semana`. */
  lista?: string | undefined
  /** `?unidade=<id>`: em conta de várias unidades, limita colunas e atendimentos à unidade. */
  unidade?: string | undefined
  /** `?acao=marcar&cliente=<id>`: o cliente já escolhido ao marcar. */
  cliente?: string | undefined
}

export type PageSlip = {
  id: string
  professionalId: string
  /** Cor do profissional (0 a 7), estável. */
  colorIndex: number
  status: AppointmentStatus
  customerName: string
  /** Nome do pet (conta pet); a ficha mostra este como nome principal. */
  petName: string | null
  /** Marcado por cima de outro atendimento: a ficha leva o selo "Encaixe". */
  squeezeIn: boolean
  services: string
  startLabel: string
  endLabel: string
  /** Cancelado fica atrás, na largura toda. */
  box: SlipBox
  /** Pede atenção: pendente de confirmação ou o próximo atendimento de hoje. */
  attention: boolean
  /** Pode ser arrastado para outro horário (aberto e na agenda que a pessoa gerencia). */
  draggable: boolean
}

/** O período inteiro de um bloqueio (pode passar de um dia; `24:00` quando termina à meia-noite). */
export type BlockSpan = { startDate: string; startTime: string; endDate: string; endTime: string }

export type PageBlock = {
  id: string
  professionalId: string
  startLabel: string
  endLabel: string
  real: BlockSpan
  topMin: number
  heightMin: number
  /** O motivo, ou "Bloqueado" quando não há ou a pessoa não o vê. */
  label: string
}

/** Coluna do dia: um profissional. `working` é o expediente do dia, em minutos. */
export type PageColumn = {
  id: string
  name: string
  avatarUrl: string | null
  colorIndex: number
  inactive: boolean
  slips: PageSlip[]
  blocks: PageBlock[]
  working: MinuteRange[]
}

/** Coluna da semana: um dia, com os atendimentos de todos os profissionais filtrados. `working` é a união dos expedientes. */
export type PageWeekColumn = {
  date: string
  weekday: Weekday
  isToday: boolean
  closed: boolean
  slips: PageSlip[]
  blocks: PageBlock[]
  working: MinuteRange[]
}

export type PageStripDay = { date: string; weekday: Weekday; isToday: boolean; closed: boolean; /** Atendimentos não cancelados. */ count: number }

export type PageListItem = {
  id: string
  professionalId: string
  professionalName: string
  colorIndex: number
  status: AppointmentStatus
  startLabel: string
  endLabel: string
  durationMin: number
  customerName: string
  petName: string | null
  squeezeIn: boolean
  services: string
  totalCents: number
  /** A unidade do atendimento (só em conta de várias unidades). */
  unit: UnitBrief | null
  /** Confirmado e já começou: dá para concluir ou marcar falta. */
  canFinish: boolean
}
export type PageListBlock = { id: string; professionalId: string; professionalName: string; startLabel: string; endLabel: string; real: BlockSpan; label: string }
export type PageListDay = { date: string; weekday: Weekday; isToday: boolean; items: PageListItem[]; blocks: PageListBlock[] }

export type PageSummary = { booked: number; completed: number; free: number; blocks: number }

export type PageDetail = {
  id: string
  status: AppointmentStatus
  date: string
  startLabel: string
  endLabel: string
  /** O instante de início gravado: a tela o devolve ao remarcar, para o servidor conferir que ninguém mexeu antes. */
  startsAtIso: string
  customer: { id: string; name: string; phoneLabel: string | null }
  professional: { id: string; name: string }
  pet: { id: string; name: string; typeLabel: string } | null
  unit: UnitBrief | null
  squeezeIn: boolean
  items: { serviceId: string; name: string; priceCents: number; durationMin: number; variant: PriceVariant | null }[]
  totalCents: number
  totalDurationMin: number
  notes: string | null
  customerNote: string | null
  /** Confirmado, hoje e ainda não começou: dá para avisar que o profissional já está livre. */
  canFreeEarly: boolean
  /** Confirmado e já começou: dá para concluir ou marcar falta. */
  canFinish: boolean
}


export type PagePrefillCustomer = {
  id: string
  name: string
  phoneLabel: string | null
  pets: { id: string; name: string; typeLabel: string; variant: PriceVariant }[]
}

export type AgendaPage = {
  view: 'dia' | 'semana' | 'lista'
  /** Na visão lista: o período. */
  listRange: 'dia' | 'semana'
  date: string
  weekday: Weekday
  today: string
  /** Segunda e domingo da semana da data. */
  weekStart: string
  weekEnd: string
  /** Anterior e próximo na unidade da visão (dia, ou semana na visão semana e na lista da semana). */
  prevDate: string
  nextDate: string
  /** Passo da grade da conta, em minutos. */
  step: number
  scope: 'all' | 'own'
  /** Profissional sem ficha ligada ao acesso: não há agenda para mostrar. */
  unlinked: boolean
  ownProfessionalId: string | null
  /** `unitIds` vazio = atende em todas as unidades. */
  professionals: { id: string; name: string; avatarUrl: string | null; colorIndex: number; unitIds: string[] }[]
  /** Quem pode receber uma marcação ou remarcação, sem o filtro de unidade da agenda (o formulário filtra pela unidade escolhida nele). */
  bookable: { id: string; name: string; unitIds: string[] }[]
  /** Unidades para o filtro da barra (vazio em conta de uma unidade: nenhum filtro). */
  units: UnitView[]
  /** A unidade do filtro (`?unidade=`), se válida. */
  unitId: string | null
  /** Profissionais escolhidos; vazio = todos. */
  selected: string[]
  showCanceled: boolean
  /** O dia da data (fechado e o motivo, só para quem pode ver). */
  closed: { closed: boolean; reason: string | null }
  strip: PageStripDay[]
  summary: PageSummary
  /** Janela da grade (dia e semana); nulo na lista. `nowMin` só quando a data (dia) ou a semana inclui hoje. */
  grid: { startMin: number; endMin: number; hours: { min: number; label: string }[]; nowMin: number | null } | null
  /** Visão dia. */
  columns: PageColumn[]
  /** Visão semana. */
  weekColumns: PageWeekColumn[]
  /** Visões lista e semana (no celular a semana é esta lista). */
  list: PageListDay[]
  /** Os detalhes dos atendimentos do que a visão mostra (o dia, ou a semana). */
  details: Record<string, PageDetail>
  services: { id: string; name: string; priceCents: number; durationMin: number }[]
  /** Opções do nicho da conta; nulo em conta sem nicho (sem pets). */
  niche: { servesCats: boolean } | null
  /** O cliente de `?cliente=` que a pessoa pode ver; nulo se não existe ou não pode. */
  prefillCustomer: PagePrefillCustomer | null
}

/** Janela das datas aceitas em `?data=`: de 2000-01-01 até dois anos (730 dias) à frente de hoje. */
const MIN_DATE = '2000-01-01'
const MAX_DAYS_AHEAD = 730
const COLORS = 8

function spanOf(ctx: TenantContext, a: { startsAt: Date; endsAt: Date; totalDurationMin: number }, range: { start: Date; end: Date }): MinuteRange {
  const startMin = a.startsAt <= range.start ? 0 : minuteOfDay(a.startsAt, ctx.timeZone)
  const endMin = a.endsAt >= range.end ? 1440 : minuteOfDay(a.endsAt, ctx.timeZone)
  return minutesOfSpan({ startMin, endMin }, a.totalDurationMin)
}

function detailOf(a: AppointmentView, canFreeEarly: boolean, canFinish: boolean): PageDetail {
  return {
    id: a.id,
    status: a.status,
    date: a.local.date,
    startLabel: a.local.start,
    endLabel: a.local.end,
    startsAtIso: toIsoInstant(a.startsAt),
    customer: a.customer,
    professional: a.professional,
    pet: a.pet,
    unit: a.unit,
    squeezeIn: a.isSqueezeIn === true,
    items: a.items,
    totalCents: a.totalCents,
    totalDurationMin: a.totalDurationMin,
    notes: a.notes ?? null,
    customerNote: a.customerNote,
    canFreeEarly,
    canFinish,
  }
}


type Prof = AgendaDay['professionals'][number]

function realOf(ctx: TenantContext, b: { startsAt: Date; endsAt: Date }): BlockSpan {
  const s = localParts(b.startsAt, ctx.timeZone)
  const e = localParts(b.endsAt, ctx.timeZone)
  const midnight = e.time === '00:00' && compareLocalDates(e.date, s.date) > 0
  return { startDate: s.date, startTime: s.time, endDate: midnight ? addDays(e.date, -1) : e.date, endTime: midnight ? '24:00' : e.time }
}
type DayData = {
  day: AgendaDay
  range: { start: Date; end: Date }
  spans: Map<string, MinuteRange>
  blockSpans: Map<string, MinuteRange>
}

function dayData(ctx: TenantContext, day: AgendaDay, selected: Set<string>): DayData {
  const range = localDayRange(day.date, ctx.timeZone)
  const profs = selected.size > 1 ? day.professionals.filter((p) => selected.has(p.id)) : day.professionals
  const spans = new Map<string, MinuteRange>()
  const blockSpans = new Map<string, MinuteRange>()
  for (const p of profs) {
    for (const a of p.appointments) spans.set(a.id, spanOf(ctx, a, range))
    for (const b of p.blocks) blockSpans.set(b.id, { startMin: parseMinuteLabel(b.local.startTime), endMin: parseMinuteLabel(b.local.endTime) })
  }
  return { day: { ...day, professionals: profs }, range, spans, blockSpans }
}

function wantedOf(d: DayData): MinuteRange[] {
  return [...d.day.professionals.flatMap((p) => p.workingRanges), ...d.spans.values(), ...d.blockSpans.values()]
}

function mergeRanges(ranges: MinuteRange[]): MinuteRange[] {
  const out: MinuteRange[] = []
  for (const r of [...ranges].sort((a, b) => a.startMin - b.startMin)) {
    const last = out[out.length - 1]
    if (last && r.startMin <= last.endMin) last.endMin = Math.max(last.endMin, r.endMin)
    else out.push({ startMin: r.startMin, endMin: r.endMin })
  }
  return out
}

export async function getAgendaPage(ctx: TenantContext, q: AgendaQuery): Promise<AgendaPage> {
  authorize(ctx, 'view_own_agenda')
  const who = actorKind(ctx)
  const now = ctx.clock()
  const today = todayIn(ctx.timeZone, now)
  const view: AgendaPage['view'] = q.visao === 'semana' ? 'semana' : q.visao === 'lista' ? 'lista' : 'dia'
  const listRange: AgendaPage['listRange'] = q.lista === 'semana' ? 'semana' : 'dia'
  const showCanceled = q.cancelados === '1'
  // Data fora de uma janela razoável (antes de 2000 ou mais de dois anos à frente) cai em hoje: nada de data absurda no banco.
  const date = q.data !== undefined && isLocalDate(q.data) && compareLocalDates(q.data, MIN_DATE) >= 0 && compareLocalDates(q.data, addDays(today, MAX_DAYS_AHEAD)) <= 0 ? q.data : today
  const { start: weekStart, end: weekEnd } = isoWeekRange(date)
  const byWeek = view === 'semana' || (view === 'lista' && listRange === 'semana')

  const [scope, every, rules, nicheSettings, serviceList, units] = await Promise.all([
    staffScope(ctx, who),
    listProfessionals(ctx, { includeInactive: true, includeArchived: true }),
    getSchedulingRules(ctx),
    getNicheSettings(ctx),
    listServices(ctx),
    listUnits(ctx),
  ])
  // Em conta de uma unidade só (menos de 2 ativas) não há filtro nem lista de unidades.
  const unitList = units.length >= 2 ? units : []
  const unitId = unitList.find((u) => u.id === q.unidade)?.id ?? null
  // A cor é do profissional, pela ordem dos ids de todos os da conta: não muda com o filtro, a semana nem a ordem de exibição.
  const colorOf = new Map(every.map((p) => p.id).sort().map((id, i) => [id, i % COLORS]))
  const color = (id: string): number => colorOf.get(id) ?? 0
  const allActive = every.filter((p) => p.active !== false && p.archived !== true)
  const everyone = allActive.filter((p) => unitId === null || p.unitIds.length === 0 || p.unitIds.includes(unitId))
  const professionals = scope.all ? everyone : everyone.filter((p) => p.id === scope.ownId)
  const unlinked = !scope.all && scope.ownId === null
  // Quem não vê todas as agendas recebe sempre a própria, qualquer que seja o pedido.
  const asked = (q.profissionais ?? q.profissional ?? '').split(',').filter((id) => professionals.some((p) => p.id === id))
  const selected = scope.all ? [...new Set(asked)] : scope.ownId !== null ? [scope.ownId] : []
  const selectedSet = new Set(selected)

  const [days, prefillCustomer] = await Promise.all([
    unlinked ? [] : getAgenda(ctx, { from: weekStart, to: weekEnd, professionalId: selected.length === 1 ? (selected[0] ?? null) : null, includeCanceled: showCanceled, ...(unitId ? { unitId } : {}) }),
    prefillOf(ctx, q.cliente, nicheSettings.niche !== null),
  ])

  const data = days.map((d) => dayData(ctx, d, selectedSet))
  const picked = data.find((d) => d.day.date === date)
  const inView = view === 'dia' ? (picked ? [picked] : []) : view === 'semana' ? data : listRange === 'semana' ? data : picked ? [picked] : []

  // O próximo atendimento de hoje (aberto e ainda não terminado) pede atenção.
  const todayData = data.find((d) => d.day.date === today)
  const next = todayData?.day.professionals
    .flatMap((p) => p.appointments)
    .filter((a) => OPEN_STATUSES.includes(a.status) && a.endsAt.getTime() > now.getTime())
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id))[0]

  const nowMinToday = minuteOfDay(now, ctx.timeZone)
  const window = view === 'lista' ? null : dayWindow(inView.flatMap(wantedOf))

  const details: Record<string, PageDetail> = {}
  const slipOf = (p: Prof, a: AppointmentView, box: SlipBox): PageSlip => ({
    id: a.id,
    professionalId: p.id,
    colorIndex: color(p.id),
    status: a.status,
    customerName: a.customer.name,
    petName: a.pet?.name ?? null,
    squeezeIn: a.isSqueezeIn === true,
    services: a.items.map((i) => i.name).join(' + '),
    startLabel: a.local.start,
    endLabel: a.local.end,
    box,
    attention: a.status === 'PENDING' || next?.id === a.id,
    draggable: (scope.all || scope.ownId === p.id) && OPEN_STATUSES.includes(a.status),
  })
  /** As fichas de um conjunto de atendimentos: os cancelados ficam atrás, na largura toda; o resto divide a largura. */
  const slipsOf = (d: DayData, items: { p: Prof; a: AppointmentView }[]): PageSlip[] => {
    if (!window) return []
    const span = (id: string): MinuteRange => d.spans.get(id) ?? { startMin: 0, endMin: 0 }
    const live = items.filter((i) => i.a.status !== 'CANCELED')
    const boxes = new Map([
      ...layoutDay(live.map((i) => ({ id: i.a.id, ...span(i.a.id) })), window.startMin, window.endMin).map((b) => [b.id, b] as const),
      ...items.filter((i) => i.a.status === 'CANCELED').flatMap((i) => fullBox({ id: i.a.id, ...span(i.a.id) }, window.startMin, window.endMin) ?? []).map((b) => [b.id, b] as const),
    ])
    return items.flatMap(({ p, a }) => {
      const box = boxes.get(a.id)
      return box ? [slipOf(p, a, box)] : []
    })
  }
  const blocksOf = (d: DayData, profs: Prof[]): PageBlock[] => {
    if (!window) return []
    return profs.flatMap((p) =>
      p.blocks.flatMap((b) => {
        const s = d.blockSpans.get(b.id)
        if (!s) return []
        const top = Math.max(s.startMin, window.startMin)
        const bottom = Math.min(s.endMin, window.endMin)
        if (bottom <= top) return []
        return [{ id: b.id, professionalId: p.id, startLabel: b.local.startTime, endLabel: b.local.endTime, real: realOf(ctx, b), topMin: top - window.startMin, heightMin: bottom - top, label: b.reason ?? 'Bloqueado' }]
      }),
    )
  }
  const gapsOf = (d: DayData, p: Prof): MinuteRange[] => {
    const isToday = d.day.date === today
    if (d.day.closed || compareLocalDates(d.day.date, today) < 0 || !p.active || p.archived) return []
    const taken: MinuteRange[] = [
      ...p.appointments.filter((a) => ACTIVE_STATUSES.includes(a.status)).flatMap((a) => d.spans.get(a.id) ?? []),
      ...p.blocks.flatMap((b) => d.blockSpans.get(b.id) ?? []),
    ]
    if (isToday) taken.push({ startMin: 0, endMin: nowMinToday })
    return freeGaps(p.workingRanges, taken, rules.slotStepMin)
  }

  for (const d of inView) {
    const isToday = d.day.date === today
    for (const p of d.day.professionals) {
      const own = scope.all || scope.ownId === p.id
      for (const a of p.appointments) {
        const confirmed = own && a.status === 'CONFIRMED'
        const started = a.startsAt.getTime() <= now.getTime()
        details[a.id] = detailOf(a, confirmed && isToday && !started, confirmed && started)
      }
    }
  }

  const strip: PageStripDay[] = data.map((d) => ({
    date: d.day.date,
    weekday: d.day.weekday,
    isToday: d.day.date === today,
    closed: d.day.closed,
    count: d.day.professionals.reduce((n, p) => n + p.appointments.filter((a) => a.status !== 'CANCELED').length, 0),
  }))

  const summary: PageSummary = { booked: 0, completed: 0, free: 0, blocks: 0 }
  // Um bloqueio de vários dias aparece em cada dia, mas conta uma vez.
  const blockIds = new Set<string>()
  for (const d of inView) {
    for (const p of d.day.professionals) {
      for (const a of p.appointments) {
        if (a.status !== 'CANCELED') summary.booked += 1
        if (a.status === 'COMPLETED') summary.completed += 1
      }
      for (const b of p.blocks) blockIds.add(b.id)
      const gaps = gapsOf(d, p)
      summary.free += gaps.reduce((n, g) => n + Math.floor((g.endMin - g.startMin) / rules.slotStepMin), 0)
    }
  }

  summary.blocks = blockIds.size

  const columns: PageColumn[] =
    view === 'dia' && picked
      ? picked.day.professionals.map((p) => ({
          id: p.id,
          name: p.name,
          avatarUrl: professionals.find((x) => x.id === p.id)?.avatarUrl ?? null,
          colorIndex: color(p.id),
          inactive: !p.active || p.archived,
          slips: slipsOf(picked, p.appointments.map((a) => ({ p, a }))),
          blocks: blocksOf(picked, [p]),
          working: p.workingRanges.map((r) => ({ startMin: r.startMin, endMin: r.endMin })),
        }))
      : []

  const weekColumns: PageWeekColumn[] =
    view === 'semana'
      ? data.map((d) => ({
          date: d.day.date,
          weekday: d.day.weekday,
          isToday: d.day.date === today,
          closed: d.day.closed,
          slips: slipsOf(d, d.day.professionals.flatMap((p) => p.appointments.map((a) => ({ p, a }))).sort((x, y) => x.a.startsAt.getTime() - y.a.startsAt.getTime())),
          blocks: blocksOf(d, d.day.professionals),
          working: mergeRanges(d.day.professionals.flatMap((p) => p.workingRanges)),
        }))
      : []

  const list: PageListDay[] =
    view !== 'dia'
      ? inView.flatMap((d) => {
          const items = d.day.professionals
            .flatMap((p) => p.appointments.map((a) => ({ p, a })))
            .sort((x, y) => x.a.startsAt.getTime() - y.a.startsAt.getTime() || x.a.id.localeCompare(y.a.id))
            .map(({ p, a }) => ({
              id: a.id,
              professionalId: p.id,
              professionalName: p.name,
              colorIndex: color(p.id),
              status: a.status,
              startLabel: a.local.start,
              endLabel: a.local.end,
              durationMin: a.totalDurationMin,
              customerName: a.customer.name,
              petName: a.pet?.name ?? null,
              squeezeIn: a.isSqueezeIn === true,
              services: a.items.map((i) => i.name).join(' + '),
              totalCents: a.totalCents,
              unit: a.unit,
              canFinish: details[a.id]?.canFinish ?? false,
            }))
          const blocks = d.day.professionals.flatMap((p) => p.blocks.map((b) => ({ id: b.id, professionalId: p.id, professionalName: p.name, startLabel: b.local.startTime, endLabel: b.local.endTime, real: realOf(ctx, b), label: b.reason ?? 'Bloqueado' })))
          return items.length === 0 && blocks.length === 0 ? [] : [{ date: d.day.date, weekday: d.day.weekday, isToday: d.day.date === today, items, blocks }]
        })
      : []

  const hours: { min: number; label: string }[] = []
  if (window) for (let m = window.startMin; m < window.endMin; m += 60) hours.push({ min: m, label: minuteLabel(m) })
  const showsToday = view === 'dia' ? date === today : view === 'semana' && data.some((d) => d.day.date === today)
  const unit = byWeek ? 7 : 1
  return {
    view,
    listRange,
    date,
    weekday: weekdayOf(date),
    today,
    weekStart,
    weekEnd,
    prevDate: addDays(date, -unit),
    nextDate: addDays(date, unit),
    step: rules.slotStepMin,
    scope: scope.all ? 'all' : 'own',
    unlinked,
    ownProfessionalId: scope.ownId,
    professionals: professionals.map((p) => ({ id: p.id, name: p.name, avatarUrl: p.avatarUrl, colorIndex: color(p.id), unitIds: p.unitIds })),
    bookable: (scope.all ? allActive : allActive.filter((p) => p.id === scope.ownId)).map((p) => ({ id: p.id, name: p.name, unitIds: p.unitIds })),
    units: unitList,
    unitId,
    selected,
    showCanceled,
    closed: { closed: picked?.day.closed ?? false, reason: picked?.day.closureReason ?? null },
    strip,
    summary,
    grid: window ? { startMin: window.startMin, endMin: window.endMin, hours, nowMin: showsToday ? nowMinToday : null } : null,
    columns,
    weekColumns,
    list,
    details,
    services: serviceList.map((s) => ({ id: s.id, name: s.name, priceCents: s.priceCents, durationMin: s.durationMin })),
    niche: nicheSettings.niche === null ? null : { servesCats: nicheSettings.options.servesCats },
    prefillCustomer,
  }
}

/** O cliente do `?cliente=`; só quem pode ver clientes o recebe, e id ruim ou desconhecido vira nulo (a folha abre sem cliente). */
async function prefillOf(ctx: TenantContext, id: string | undefined, petNiche: boolean): Promise<PagePrefillCustomer | null> {
  if (!id || !can(ctx.actor, 'view_clients')) return null
  try {
    const [c, pets] = await Promise.all([getCustomer(ctx, id), petNiche ? listPets(ctx, id) : []])
    return { id: c.id, name: c.name, phoneLabel: c.phoneLabel, pets: pets.map((p) => ({ id: p.id, name: p.name, typeLabel: p.typeLabel, variant: p.variant })) }
  } catch (err) {
    if (err instanceof DomainError) return null
    throw err
  }
}
