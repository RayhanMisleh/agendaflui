import type { AppointmentStatus, PetSize, PetSpecies } from '@/server/db/generated/client'
import { variantDef, variantOfPet } from '@/server/niches'
import { fromIsoInstant, localParts } from '@/server/time'

/*
 * O evento do Google Agenda a partir de um agendamento: funções puras (sem banco, rede nem relógio). O id do evento é
 * determinístico (`af` + o id do agendamento sem hífens), então enviar duas vezes atualiza o mesmo evento em vez de duplicar.
 */

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created'

const TITLE_MAX = 200

export type CalendarAppointment = {
  id: string
  status: AppointmentStatus
  startsAt: Date
  endsAt: Date
  customerName: string
  customerNote: string | null
  /** Rótulo do pet do atendimento, como "Rex (Cão médio)"; nulo enquanto o agendamento não tem pet. */
  petLabel: string | null
  serviceNames: string[]
  /** A unidade do atendimento (só em conta de várias unidades). */
  unit: { name: string; address: string } | null
}

export type CalendarEventBody = {
  id: string
  status: 'confirmed'
  summary: string
  description: string
  /** O endereço da unidade do atendimento; na cópia do cliente, o da loja quando não há unidade. */
  location?: string
  start: { dateTime: string; timeZone: string }
  end: { dateTime: string; timeZone: string }
  extendedProperties: { private: { agendafluiAppointmentId: string } }
  reminders: { useDefault: true }
}

/** `af` + 32 hexadecimais em minúsculas: só caracteres do alfabeto base32hex que o Google exige nos ids. */
export function calendarEventId(appointmentId: string): string {
  return `af${appointmentId.replaceAll('-', '').toLowerCase()}`
}

/** PENDING, CONFIRMED e COMPLETED viram evento; CANCELED e NO_SHOW apagam. */
export function isCalendarVisible(status: AppointmentStatus): boolean {
  return status === 'PENDING' || status === 'CONFIRMED' || status === 'COMPLETED'
}

/** "Rex (Cão médio)", "Mia (Gato)": o nome do pet e o animal e porte de hoje. */
export function petEventLabel(p: { name: string; species: PetSpecies; size: PetSize | null }): string {
  return `${p.name} (${variantDef(variantOfPet(p)).label})`
}

/** "Banho + Hidratação · Rex (Cão médio)"; sem pet, o nome do cliente. Passou de 200 caracteres, termina em "…". */
export function formatEventTitle(i: { services: string[]; customerName: string; petLabel?: string | null }): string {
  const titulo = `${i.services.join(' + ')} · ${i.petLabel ?? i.customerName}`
  return titulo.length <= TITLE_MAX ? titulo : `${titulo.slice(0, TITLE_MAX - 1).trimEnd()}…`
}

const two = (n: number): string => String(Math.abs(n)).padStart(2, '0')

/** O instante em hora local com deslocamento (`2026-11-26T14:00:00-03:00`), pelo `src/server/time`. */
function localDateTime(instant: Date, timeZone: string): string {
  const { date, time } = localParts(instant, timeZone)
  const asUtc = fromIsoInstant(`${date}T${time}:00.000Z`)
  const offsetMin = Math.round((asUtc.getTime() - instant.getTime()) / 60_000)
  const sign = offsetMin < 0 ? '-' : '+'
  return `${date}T${time}:00${sign}${two(Math.trunc(offsetMin / 60))}:${two(offsetMin % 60)}`
}

export function buildCalendarEvent(a: CalendarAppointment, o: { timeZone: string; painelUrl: string }): CalendarEventBody {
  const linhas = [`Cliente: ${a.customerName}`]
  if (a.customerNote !== null && a.customerNote.trim() !== '') linhas.push(`Observação do cliente: ${a.customerNote.trim()}`)
  if (a.status === 'PENDING') linhas.push('Aguardando confirmação.')
  if (a.unit !== null) linhas.push(`Unidade: ${a.unit.name}`)
  linhas.push(`Abrir no painel: ${o.painelUrl}`)
  return {
    id: calendarEventId(a.id),
    status: 'confirmed',
    summary: formatEventTitle({ services: a.serviceNames, customerName: a.customerName, petLabel: a.petLabel }),
    description: linhas.join('\n'),
    ...(a.unit !== null && a.unit.address !== '' ? { location: a.unit.address } : {}),
    start: { dateTime: localDateTime(a.startsAt, o.timeZone), timeZone: o.timeZone },
    end: { dateTime: localDateTime(a.endsAt, o.timeZone), timeZone: o.timeZone },
    extendedProperties: { private: { agendafluiAppointmentId: a.id } },
    reminders: { useDefault: true },
  }
}

/** A cópia do cliente tem outro id (`ac` + o id do agendamento): a mesma pessoa pode ser da equipe e cliente na mesma agenda. */
export function customerCalendarEventId(appointmentId: string): string {
  return `ac${appointmentId.replaceAll('-', '').toLowerCase()}`
}

export type CustomerCalendarAppointment = {
  id: string
  status: AppointmentStatus
  startsAt: Date
  endsAt: Date
  storeName: string
  address: string | null
  professionalName: string
  petName: string | null
  serviceNames: string[]
  unit: { name: string; address: string } | null
}

/** "Banho + Tosa · Rex — Focinho Feliz"; sem pet, só serviços e loja. Passou de 200 caracteres, termina em "…". */
export function formatCustomerEventTitle(i: { services: string[]; petName: string | null; storeName: string }): string {
  const servicos = i.services.join(' + ')
  const titulo = `${i.petName === null ? servicos : `${servicos} · ${i.petName}`} — ${i.storeName}`
  return titulo.length <= TITLE_MAX ? titulo : `${titulo.slice(0, TITLE_MAX - 1).trimEnd()}…`
}

/** O evento na agenda do cliente: o que foi marcado, com quem, onde e o link do horário (para remarcar ou cancelar). */
export function buildCustomerCalendarEvent(a: CustomerCalendarAppointment, o: { timeZone: string; horarioUrl: string }): CalendarEventBody {
  const linhas = [`Com ${a.professionalName}`]
  if (a.unit !== null) linhas.push(`Unidade: ${a.unit.name}`)
  if (a.status === 'PENDING') linhas.push('Aguardando a loja confirmar.')
  linhas.push(`Ver, remarcar ou cancelar: ${o.horarioUrl}`)
  return {
    id: customerCalendarEventId(a.id),
    status: 'confirmed',
    summary: formatCustomerEventTitle({ services: a.serviceNames, petName: a.petName, storeName: a.storeName }),
    description: linhas.join('\n'),
    ...(a.unit !== null && a.unit.address !== '' ? { location: a.unit.address } : a.address !== null && a.address !== '' ? { location: a.address } : {}),
    start: { dateTime: localDateTime(a.startsAt, o.timeZone), timeZone: o.timeZone },
    end: { dateTime: localDateTime(a.endsAt, o.timeZone), timeZone: o.timeZone },
    extendedProperties: { private: { agendafluiAppointmentId: a.id } },
    reminders: { useDefault: true },
  }
}
