import { after } from 'next/server'
import { clientIp, ipLimitKeyPart } from '@/server/auth/client-ip'
import { hitRateLimit, LIMITS, limitKey } from '@/server/auth/rate-limit-db'
import { checkAsaasWebhookToken, processEvent, storeWebhookEvent } from '@/server/domain/platform/billing/events'
import { env } from '@/server/env'

/*
 * Webhook do Asaas: `POST /webhooks/asaas` no APP_HOST, uma URL e uma conta. O cabeçalho `asaas-access-token` autentica; o corpo
 * só é gravado (a situação vem da consulta à API) e o processamento roda depois da resposta, com o agendador de rede de
 * segurança. A resposta é sempre sem corpo; erro de negócio nunca vira 5xx (o Asaas interrompe a fila depois de falhas seguidas).
 */

const vazia = (status: number, extra: Record<string, string> = {}): Response => new Response(null, { status, headers: { 'cache-control': 'no-store', ...extra } })

export async function POST(request: Request): Promise<Response> {
  try {
    const token = await checkAsaasWebhookToken(request.headers.get('asaas-access-token'))
    if (token === 'invalid') return vazia(401)
    if (token === 'disconnected') return vazia(200)

    // Sem IP confiável (TRUSTED_PROXY_HOPS=0) não há como separar quem chama: o limite não se aplica.
    const ip = clientIp(request.headers, env.TRUSTED_PROXY_HOPS)
    if (ip !== null) {
      const r = await hitRateLimit(limitKey('webhook-asaas-ip', ipLimitKeyPart(ip)), LIMITS.webhookAsaasIp, new Date())
      if (!r.allowed) return vazia(429, { 'retry-after': String(r.retryAfterSec) })
    }

    let raw: unknown
    try {
      raw = JSON.parse(await request.text())
    } catch {
      return vazia(200)
    }
    const stored = await storeWebhookEvent(raw, new Date())
    if (stored === null) return vazia(200)
    // Também na reentrega: se o primeiro processamento não rodou, este o repete (processar é idempotente).
    after(() => processEvent(stored.id, new Date()))
    return vazia(200)
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'asaas_webhook_error', error: err instanceof Error ? err.name : 'unknown' }))
    return vazia(500)
  }
}
