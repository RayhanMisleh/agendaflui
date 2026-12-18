import { areaLink } from '@/server/area-links'
import { googleClient } from '@/server/auth/google/config'
import { prisma } from '@/server/db/client'
import { integrations, IntegrationError } from '@/server/integrations'
import { unitAddressLabel } from '@/server/domain/units/units'
import { addMinutes, localParts } from '@/server/time'
import { enqueueCalendarForUserRaw } from './backfill'
import { claimCalendarSyncs, type ClaimedSync } from './claim'
import { buildCalendarEvent, buildCustomerCalendarEvent, calendarEventId, customerCalendarEventId, isCalendarVisible, petEventLabel, type CalendarEventBody } from './event'
import { openCalendarToken } from './token'

/*
 * O envio ao Google Agenda é uma RECONCILIAÇÃO: para cada linha atrasada de `calendar_syncs` o agendador lê o estado atual do
 * agendamento e deixa o Google igual a ele (grava o evento ou apaga). Repetir é inofensivo (id determinístico + PUT). A rodada
 * termina gravando `synced_generation` com a geração que reservou: mudança no meio do envio só sobe a geração e a linha volta
 * na rodada seguinte. O Google nunca é chamado dentro de transação nem pela gravação do agendamento.
 */

export const CALENDAR_RETRY_MINUTES = [1, 5, 15, 60, 240] as const
export const CALENDAR_MAX_ATTEMPTS = 6
const DEFAULT_LIMIT = 50
const LIMITED_WAIT_MIN = 1
const UNCONFIGURED_WAIT_MIN = 15
const UNREADABLE_WAIT_MIN = 15
/** Quanto tempo uma rodada trabalha antes de soltar o resto: bem menos que a reserva (`CALENDAR_CLAIM_MINUTES`). */
export const CALENDAR_ROUND_BUDGET_MS = 60_000

export type CalendarRoundResult = { upserted: number; deleted: number; revoked: number; retried: number; failed: number; skipped: number }

/** O que se sabe do acesso de uma pessoa nesta rodada (nunca gravado: o token de acesso vive só aqui). */
type Access =
  /** `calendarId`: a agenda "Agenda Flui" da pessoa, lida do banco uma vez por rodada (`undefined` = ainda não lida). */
  | { kind: 'ok'; accessToken: string; sealed: string; calendarId?: string | null }
  | { kind: 'revoked' }
  | { kind: 'none' }
  | { kind: 'wait'; minutes: number }
  | { kind: 'error'; code: string }

type Round = {
  now: Date
  result: CalendarRoundResult
  access: Map<string, Access>
  touched: Set<string>
  client: Awaited<ReturnType<typeof googleClient>> | undefined
}

type Step = { kind: 'done' } | { kind: 'skipped' } | { kind: 'wait'; minutes: number } | { kind: 'error'; code: string } | { kind: 'fatal'; code: string }

/**
 * Desliga a ligação (`REVOKED`) só se o token usado ainda é o guardado: uma religação feita no meio do caminho troca o selo e
 * não é desfeita. Devolve se desligou.
 */
export async function markCalendarRevoked(userId: string, usedSealed: string, now: Date): Promise<boolean> {
  const r = await prisma.calendarConnection.updateMany({
    where: { userId, status: 'CONNECTED', refreshTokenEnc: usedSealed },
    data: { status: 'REVOKED', revokedAt: now, refreshTokenEnc: null },
  })
  return r.count === 1
}

const nameOf = (err: unknown): string => (err instanceof Error ? err.name : 'desconhecido')

async function accessFor(round: Round, userId: string): Promise<Access> {
  const cached = round.access.get(userId)
  if (cached !== undefined) return cached
  const state = await openAccess(round, userId)
  round.access.set(userId, state)
  return state
}

async function openAccess(round: Round, userId: string): Promise<Access> {
  const token = await openCalendarToken(userId)
  if (token === null) return { kind: 'none' }
  if (token.kind === 'unreadable') {
    // Selo que não abre pode ser chave trocada (conserto do operador devolve tudo): nada é apagado nem revogado. A linha espera sem
    // contar tentativa e o erro já foi ao log (`calendar_token_unreadable`). Só um invalid_grant do Google revoga.
    return { kind: 'wait', minutes: UNREADABLE_WAIT_MIN }
  }
  round.client ??= await googleClient()
  if (round.client === null) return { kind: 'wait', minutes: UNCONFIGURED_WAIT_MIN }
  try {
    const { accessToken } = await integrations().google.refreshAccessToken({
      clientId: round.client.clientId,
      clientSecret: round.client.clientSecret,
      refreshToken: token.refreshToken,
    })
    return { kind: 'ok', accessToken, sealed: token.sealed }
  } catch (err) {
    if (err instanceof IntegrationError) {
      if (err.code === 'revoked') {
        if (await markCalendarRevoked(userId, token.sealed, round.now)) round.result.revoked += 1
        return { kind: 'revoked' }
      }
      if (err.code === 'rate_limited') return { kind: 'wait', minutes: LIMITED_WAIT_MIN }
      return { kind: 'error', code: err.code }
    }
    console.error(`[agenda] erro ao renovar o acesso: ${nameOf(err)}`)
    return { kind: 'error', code: 'unexpected' }
  }
}

/** Faz uma chamada ao Google com o acesso da pessoa e traduz o resultado (o que fazer com a linha). */
async function withAccess(round: Round, userId: string, call: (accessToken: string) => Promise<void>): Promise<Step> {
  const access = await accessFor(round, userId)
  switch (access.kind) {
    case 'revoked':
    case 'none':
      return { kind: 'skipped' }
    case 'wait':
      return { kind: 'wait', minutes: access.minutes }
    case 'error':
      return { kind: 'error', code: access.code }
    case 'ok':
      break
  }
  try {
    await call(access.accessToken)
    round.touched.add(userId)
    return { kind: 'done' }
  } catch (err) {
    if (!(err instanceof IntegrationError)) {
      console.error(`[agenda] erro ao falar com o Google: ${nameOf(err)}`)
      return { kind: 'fatal', code: 'unexpected' }
    }
    switch (err.code) {
      case 'revoked':
        // Um 401/403 no evento não prova que o token de renovação morreu (acesso vencido, proxy): nada é apagado aqui. O acesso é
        // descartado e a linha tenta de novo; só um invalid_grant na renovação revoga.
        round.access.delete(userId)
        return { kind: 'error', code: err.code }
      case 'rate_limited':
        round.access.set(userId, { kind: 'wait', minutes: LIMITED_WAIT_MIN })
        return { kind: 'wait', minutes: LIMITED_WAIT_MIN }
      case 'rejected':
        return { kind: 'fatal', code: err.code }
      case 'timeout':
      case 'unavailable':
        // O Google está lento ou fora: as outras linhas desta pessoa nem tentam nesta rodada (cada tentativa custaria o tempo limite).
        round.access.set(userId, { kind: 'wait', minutes: LIMITED_WAIT_MIN })
        return { kind: 'error', code: err.code }
      default:
        return { kind: 'error', code: err.code }
    }
  }
}

const CALENDAR_NAME = 'Agenda Flui'
const CALENDAR_TIME_ZONE = 'America/Sao_Paulo'

/** O id da agenda da pessoa (`null` = ainda não tem), lido do banco uma vez por rodada. */
async function calendarIdOf(round: Round, userId: string): Promise<string | null> {
  const access = round.access.get(userId)
  if (access?.kind === 'ok' && access.calendarId !== undefined) return access.calendarId
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { googleCalendarId: true } })
  const id = u?.googleCalendarId ?? null
  if (access?.kind === 'ok') access.calendarId = id
  return id
}

/** Garante a agenda: usa a guardada ou cria a "Agenda Flui" no Google dela e grava o id (sem sobrescrever o de outra rodada). */
async function ensureCalendar(round: Round, userId: string, accessToken: string): Promise<string> {
  const existente = await calendarIdOf(round, userId)
  if (existente !== null) return existente
  const { id } = await integrations().google.createCalendar({ accessToken, summary: CALENDAR_NAME, timeZone: CALENDAR_TIME_ZONE })
  const gravou = await prisma.user.updateMany({ where: { id: userId, googleCalendarId: null }, data: { googleCalendarId: id } })
  let final = id
  if (gravou.count === 0) {
    // Outra rodada gravou antes: vale a dela (a agenda criada aqui fica sobrando no Google).
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { googleCalendarId: true } })
    final = u?.googleCalendarId ?? id
  }
  const access = round.access.get(userId)
  if (access?.kind === 'ok') access.calendarId = final
  return final
}

/** Grava o evento na agenda da pessoa. Agenda apagada no Google: esquece o id, cria outra, tenta de novo uma vez e reenfileira os futuros dela. */
async function putEvent(round: Round, userId: string, accessToken: string, event: CalendarEventBody): Promise<void> {
  const google = integrations().google
  const calendarId = await ensureCalendar(round, userId, accessToken)
  try {
    await google.upsertEvent({ accessToken, calendarId, event })
  } catch (err) {
    if (!(err instanceof IntegrationError) || err.code !== 'calendar_gone') throw err
    await prisma.user.updateMany({ where: { id: userId, googleCalendarId: calendarId }, data: { googleCalendarId: null } })
    const access = round.access.get(userId)
    if (access?.kind === 'ok') access.calendarId = null
    const novo = await ensureCalendar(round, userId, accessToken)
    await google.upsertEvent({ accessToken, calendarId: novo, event })
    await prisma.$transaction((tx) => enqueueCalendarForUserRaw(tx, { userId, now: round.now }))
  }
}

/** Apaga o evento da agenda da pessoa; sem agenda não há o que apagar. */
async function removeEvent(round: Round, userId: string, accessToken: string, eventId: string): Promise<void> {
  const calendarId = await calendarIdOf(round, userId)
  if (calendarId !== null) await integrations().google.deleteEvent({ accessToken, calendarId, eventId })
}

/** Solta a reserva (e, se pedido, adia) sem contar tentativa. */
async function release(line: ClaimedSync, nextAttemptAt: Date | null): Promise<void> {
  await prisma.calendarSync.updateMany({
    where: { id: line.id, lockedBy: line.lockedBy },
    data: { lockedUntil: null, lockedBy: null, ...(nextAttemptAt !== null ? { nextAttemptAt } : {}) },
  })
}

/** Falha que se repete: espera crescente; na 6ª para. Só vale se a geração ainda é a que se tentou (senão, a mudança já a revive). */
async function penalize(round: Round, line: ClaimedSync, code: string): Promise<void> {
  const attempts = Math.min(line.attempts + 1, CALENDAR_MAX_ATTEMPTS)
  const gaveUp = attempts >= CALENDAR_MAX_ATTEMPTS
  const wait = CALENDAR_RETRY_MINUTES[Math.min(attempts, CALENDAR_RETRY_MINUTES.length) - 1] ?? CALENDAR_RETRY_MINUTES[0]
  const r = await prisma.calendarSync.updateMany({
    where: { id: line.id, lockedBy: line.lockedBy, generation: line.generation },
    data: {
      attempts,
      lastError: code.slice(0, 40),
      lockedUntil: null,
      lockedBy: null,
      ...(gaveUp ? { failedAt: round.now } : { nextAttemptAt: addMinutes(round.now, wait) }),
    },
  })
  if (r.count === 0) await release(line, null)
  if (gaveUp) round.result.failed += 1
  else round.result.retried += 1
}

/** Erro que não adianta repetir: a linha para na hora. */
async function giveUp(round: Round, line: ClaimedSync, code: string): Promise<void> {
  const r = await prisma.calendarSync.updateMany({
    where: { id: line.id, lockedBy: line.lockedBy, generation: line.generation },
    data: { attempts: Math.min(line.attempts + 1, CALENDAR_MAX_ATTEMPTS), lastError: code.slice(0, 40), failedAt: round.now, lockedUntil: null, lockedBy: null },
  })
  if (r.count === 0) await release(line, null)
  round.result.failed += 1
}

/** A linha ficou igual ao Google até a geração que se leu. */
async function finishSynced(line: ClaimedSync, placed: { staff: string | null; customer: string | null }): Promise<void> {
  await prisma.calendarSync.updateMany({
    where: { id: line.id, lockedBy: line.lockedBy },
    data: {
      syncedGeneration: line.generation,
      placedUserId: placed.staff,
      customerPlacedUserId: placed.customer,
      attempts: 0,
      nextAttemptAt: null,
      lastError: null,
      lockedUntil: null,
      lockedBy: null,
    },
  })
}

/** Passo que não terminou: a linha espera (`wait`), conta tentativa (`error`) ou para (`fatal`). */
type Stop = Extract<Step, { kind: 'wait' | 'error' | 'fatal' }>

const isStop = (step: Step): step is Stop => step.kind === 'wait' || step.kind === 'error' || step.kind === 'fatal'

/** Das paradas das duas cópias, a que decide o destino da linha: parar > contar tentativa > esperar. */
function worst(a: Stop | null, b: Stop | null): Stop | null {
  const peso = (s: Stop | null): number => (s === null ? 0 : s.kind === 'wait' ? 1 : s.kind === 'error' ? 2 : 3)
  return peso(b) > peso(a) ? b : a
}

/**
 * A linha não terminou (uma das cópias parou): grava onde cada evento está agora (o que uma cópia já fez não se perde) e trata a
 * linha pela parada (espera sem contar tentativa, conta tentativa ou para).
 */
async function stopLine(round: Round, line: ClaimedSync, step: Stop, placed: { staff: string | null; customer: string | null }): Promise<void> {
  await prisma.calendarSync.updateMany({
    where: { id: line.id, lockedBy: line.lockedBy },
    data: { placedUserId: placed.staff, customerPlacedUserId: placed.customer },
  })
  switch (step.kind) {
    case 'wait':
      await release(line, addMinutes(round.now, step.minutes))
      round.result.skipped += 1
      return
    case 'error':
      await penalize(round, line, step.code)
      return
    case 'fatal':
      await giveUp(round, line, step.code)
      return
  }
}

/**
 * Deixa UM evento (o da equipe ou a cópia do cliente) igual ao agendamento: sai da agenda de quem tinha se mudou de dono ou não
 * vale mais, e é gravado na agenda de `target`. Devolve onde o evento está e, se não terminou, a parada (`stop`). Não mexe na
 * linha: as duas cópias são conciliadas uma independente da outra, e quem chama decide o destino da linha.
 */
async function reconcile(
  round: Round,
  p: { placed: string | null; target: string | null; want: boolean; eventId: string; event: () => CalendarEventBody },
): Promise<{ placed: string | null; stop: Stop | null }> {
  const eventId = p.eventId
  let placed = p.placed
  // O evento mudou de dono ou não vale mais: sai da agenda de quem tinha (se ela ainda está ligada).
  if (placed !== null && (placed !== p.target || !p.want)) {
    const antigo = placed
    const step = await withAccess(round, antigo, (accessToken) => removeEvent(round, antigo, accessToken, eventId))
    if (isStop(step)) return { placed, stop: step }
    if (step.kind === 'done') round.result.deleted += 1
    placed = null
  } else if (placed === null && !p.want && p.target !== null) {
    // Não se sabe onde o evento está (ligação desligada ou revogada no meio do caminho esquece o lugar): apaga na agenda atual.
    // O Google responde 404/410 se não há evento, e isso já conta como feito.
    const atual = p.target
    const step = await withAccess(round, atual, (accessToken) => removeEvent(round, atual, accessToken, eventId))
    if (isStop(step)) return { placed, stop: step }
  }
  if (p.want && p.target !== null) {
    const event = p.event()
    const target = p.target
    const step = await withAccess(round, target, (accessToken) => putEvent(round, target, accessToken, event))
    if (isStop(step)) return { placed, stop: step }
    // Acesso retirado: nada a fazer agora e o evento (se havia) continua onde está.
    if (step.kind === 'done') {
      round.result.upserted += 1
      placed = target
    } else if (p.placed === target) {
      placed = target
    }
  }
  return { placed, stop: null }
}

async function processLine(round: Round, line: ClaimedSync): Promise<void> {
  const a = await prisma.appointment.findFirst({
    where: { id: line.appointmentId, businessId: line.businessId },
    select: {
      id: true,
      status: true,
      startsAt: true,
      endsAt: true,
      customerNote: true,
      customer: {
        select: {
          name: true,
          archivedAt: true,
          userId: true,
          user: { select: { calendarConnection: { select: { status: true } } } },
        },
      },
      pet: { select: { name: true, species: true, size: true } },
      unit: { select: { name: true, addressLine: true, city: true, state: true, postalCode: true } },
      items: { select: { name: true }, orderBy: { position: 'asc' } },
      business: { select: { slug: true, name: true, timezone: true, addressLine: true, city: true, state: true, branding: { select: { displayName: true } } } },
      professional: {
        select: {
          name: true,
          membership: { select: { active: true, userId: true, user: { select: { calendarConnection: { select: { status: true } } } } } },
        },
      },
    },
  })
  if (a === null) {
    await finishSynced(line, { staff: null, customer: null })
    round.result.skipped += 1
    return
  }
  const want = isCalendarVisible(a.status)
  const tz = a.business.timezone
  const unit = a.unit === null ? null : { name: a.unit.name, address: unitAddressLabel(a.unit) }

  // 1. A agenda de quem atende.
  const vinculo = a.professional.membership
  const equipe = vinculo !== null && vinculo.active && vinculo.user.calendarConnection?.status === 'CONNECTED' ? vinculo.userId : null
  const daEquipe = await reconcile(round, {
    placed: line.placedUserId,
    target: equipe,
    want,
    eventId: calendarEventId(a.id),
    event: () =>
      buildCalendarEvent(
        {
          id: a.id,
          status: a.status,
          startsAt: a.startsAt,
          endsAt: a.endsAt,
          customerName: a.customer.name,
          customerNote: a.customerNote,
          petLabel: a.pet === null ? null : petEventLabel(a.pet),
          serviceNames: a.items.map((i) => i.name),
          unit,
        },
        { timeZone: tz, painelUrl: areaLink('app', `/painel/agenda?data=${localParts(a.startsAt, tz).date}&ag=${a.id}`) },
      ),
  })

  // 2. A cópia de quem marcou (cliente com conta, ficha ativa e agenda ligada).
  const c = a.customer
  const cliente = c.userId !== null && c.archivedAt === null && c.user?.calendarConnection?.status === 'CONNECTED' ? c.userId : null
  const b = a.business
  const lugar = [b.city, b.state].filter((x): x is string => x !== null && x !== '').join(' - ')
  const address = [b.addressLine, lugar].filter((x): x is string => x !== null && x !== '').join(', ')
  const doCliente = await reconcile(round, {
    placed: line.customerPlacedUserId,
    target: cliente,
    want,
    eventId: customerCalendarEventId(a.id),
    event: () =>
      buildCustomerCalendarEvent(
        {
          id: a.id,
          status: a.status,
          startsAt: a.startsAt,
          endsAt: a.endsAt,
          storeName: b.branding?.displayName ?? b.name,
          address: address === '' ? null : address,
          professionalName: a.professional.name,
          petName: a.pet?.name ?? null,
          serviceNames: a.items.map((i) => i.name),
          unit,
        },
        { timeZone: tz, horarioUrl: areaLink('app', `/${b.slug}/horarios/${a.id}`) },
      ),
  })
  // Uma cópia que para (o Google de quem atende recusando, por exemplo) não impede a outra; a linha só fecha com as duas.
  const placed = { staff: daEquipe.placed, customer: doCliente.placed }
  const stop = worst(daEquipe.stop, doCliente.stop)
  if (stop !== null) await stopLine(round, line, stop, placed)
  else await finishSynced(line, placed)
}

/**
 * Uma rodada: reserva as linhas atrasadas e as deixa iguais ao Google, uma de cada vez. Nunca lança por causa de uma linha; o
 * que não terminou volta com espera (ver `CALENDAR_RETRY_MINUTES`). Um token de acesso por pessoa por rodada.
 */
export async function processCalendarSyncs(o: { now?: Date; limit?: number; budgetMs?: number } = {}): Promise<CalendarRoundResult> {
  const now = o.now ?? new Date()
  const result: CalendarRoundResult = { upserted: 0, deleted: 0, revoked: 0, retried: 0, failed: 0, skipped: 0 }
  const round: Round = { now, result, access: new Map(), touched: new Set(), client: undefined }
  const lines = await claimCalendarSyncs(now, o.limit ?? DEFAULT_LIMIT)
  const deadline = Date.now() + (o.budgetMs ?? CALENDAR_ROUND_BUDGET_MS)
  for (const line of lines) {
    if (Date.now() >= deadline) {
      // Sem tempo: devolve a linha sem contar tentativa; a próxima rodada a pega (e a reserva nunca vence com a rodada ainda mexendo nela).
      try {
        await release(line, null)
      } catch (err) {
        console.error(`[agenda] erro ao soltar a linha: ${nameOf(err)}`)
      }
      round.result.skipped += 1
      continue
    }
    try {
      await processLine(round, line)
    } catch (err) {
      console.error(`[agenda] erro numa linha: ${nameOf(err)}`)
      try {
        await penalize(round, line, 'unexpected')
      } catch (inner) {
        console.error(`[agenda] erro ao adiar a linha: ${nameOf(inner)}`)
      }
    }
  }
  if (round.touched.size > 0) {
    await prisma.calendarConnection.updateMany({ where: { userId: { in: [...round.touched] }, status: 'CONNECTED' }, data: { lastSyncedAt: now } })
  }
  return result
}
