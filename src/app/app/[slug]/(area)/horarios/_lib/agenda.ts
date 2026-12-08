import 'server-only'
import { getCalendarStatus } from '@/server/calendar/connection'
import { isGoogleConfigured } from '@/server/domain/platform/google-settings'

export type AgendaDoCliente = { state: 'off' | 'on' | 'revoked' }

/** Se a Google Agenda do cliente está ligada. `null` quando o Google não está configurado na plataforma (nada a mostrar). */
export async function agendaDoCliente(userId: string): Promise<AgendaDoCliente | null> {
  const [configurado, status] = await Promise.all([isGoogleConfigured(), getCalendarStatus(userId)])
  return configurado ? { state: status.state } : null
}
