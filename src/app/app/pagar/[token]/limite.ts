import 'server-only'
import { headers } from 'next/headers'
import { clientIp, ipLimitKeyPart } from '@/server/auth/client-ip'
import { hitRateLimit, LIMITS, limitKey, type LimitRule } from '@/server/auth/rate-limit-db'
import { env } from '@/server/env'

/**
 * Conta uma chamada à página pública por IP (havendo IP confiável) e depois por token. `false`: passou do teto. O IP vem
 * primeiro: quem já passou do teto não cria linhas novas por token. Sem IP, só por token. `regraToken` e `regraIp` podem
 * diferir (a conferência é 1 a cada 20 s por token, mas o IP, que pode ser de uma rede compartilhada, usa o teto da página).
 * O chamador só usa isto com token bem formado: chave com texto livre encheria a tabela de limites.
 */
export async function dentroDoLimite(
  token: string,
  now: Date,
  regraToken: LimitRule = LIMITS.paymentPage,
  prefixo = 'pagar',
  regraIp: LimitRule = regraToken,
): Promise<boolean> {
  const ip = clientIp(await headers(), env.TRUSTED_PROXY_HOPS)
  if (ip !== null && !(await hitRateLimit(limitKey(`${prefixo}-ip`, ipLimitKeyPart(ip)), regraIp, now)).allowed) return false
  return (await hitRateLimit(limitKey(prefixo, token), regraToken, now)).allowed
}
