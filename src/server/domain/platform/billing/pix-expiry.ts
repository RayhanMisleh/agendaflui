import { toInstant } from '@/server/time'

const TZ = 'America/Sao_Paulo'

/**
 * `expirationDate` do Asaas (`2026-12-20 23:59:59`, horário de Brasília) → instante. Sem validade informada vale `null`; texto
 * ilegível vale `unreadable` ("já expirou", para o código ser buscado de novo).
 */
export function parsePixExpiry(text: string | null, unreadable: Date): Date | null {
  if (text === null) return null
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(text)
  if (m === null) return unreadable
  try {
    return toInstant(m[1] as string, m[2] as string, TZ)
  } catch {
    return unreadable
  }
}
