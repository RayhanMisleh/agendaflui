import 'server-only'
import { headers } from 'next/headers'
import { clientIp, ipLimitKeyPart } from '@/server/auth/client-ip'
import { hitRateLimit, LIMITS, limitKey, type LimitRule } from '@/server/auth/rate-limit-db'
import { env } from '@/server/env'

/**
 * Conta uma chamada à página pública por token e, havendo IP confiável, por IP (sem IP, só por token). `false`: passou do teto.
 * O chamador só usa isto com token bem formado: chave com texto livre encheria a tabela de limites.
 */
export async function dentroDoLimite(token: string, now: Date, regra: LimitRule = LIMITS.paymentPage, prefixo = 'pagar'): Promise<boolean> {
  const porToken = await hitRateLimit(limitKey(prefixo, token), regra, now)
  if (!porToken.allowed) return false
  const ip = clientIp(await headers(), env.TRUSTED_PROXY_HOPS)
  if (ip === null) return true
  return (await hitRateLimit(limitKey(`${prefixo}-ip`, ipLimitKeyPart(ip)), regra, now)).allowed
}
