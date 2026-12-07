import { after } from 'next/server'
import { clientIp, ipLimitKeyPart } from '@/server/auth/client-ip'
import { hitRateLimit, LIMITS, limitKey } from '@/server/auth/rate-limit-db'
import { checkAsaasWebhookToken, processEvent, storeWebhookEvent } from '@/server/domain/platform/billing/events'
import { env } from '@/server/env'

/*
 * Webhook do Asaas: `POST /webhooks/asaas` no APP_HOST, uma URL e uma conta. O cabeçalho `asaas-access-token` autentica; o corpo
 * só é gravado (a situação vem da consulta à API) e o processamento roda depois da resposta, com o agendador de rede de
 * segurança. Corpo acima de 1 MB: 413. Quem tem o token certo nunca recebe 429: acima do teto por IP o evento é gravado e a resposta
 * é 200, mas o processamento fica para o agendador (o Asaas penaliza a fila com respostas de erro). A resposta é sempre sem corpo;
 * erro de negócio nunca vira 5xx (o Asaas interrompe a fila depois de falhas seguidas).
 */

/** Teto do corpo (o webhook do Asaas tem poucos KB). */
const MAX_BODY = 1_000_000

const vazia = (status: number, extra: Record<string, string> = {}): Response => new Response(null, { status, headers: { 'cache-control': 'no-store', ...extra } })

export async function POST(request: Request): Promise<Response> {
  try {
    const token = await checkAsaasWebhookToken(request.headers.get('asaas-access-token'))
    if (token === 'invalid') return vazia(401)
    if (token === 'disconnected') return vazia(200)

    const declared = Number(request.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_BODY) return vazia(413)

    // Sem IP confiável (TRUSTED_PROXY_HOPS=0) não há como separar quem chama: o limite não se aplica.
    const ip = clientIp(request.headers, env.TRUSTED_PROXY_HOPS)
    const overLimit = ip !== null && !(await hitRateLimit(limitKey('webhook-asaas-ip', ipLimitKeyPart(ip)), LIMITS.webhookAsaasIp, new Date())).allowed

    const text = await request.text()
    if (text.length > MAX_BODY) return vazia(413)
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      return vazia(200)
    }
    const stored = await storeWebhookEvent(raw, new Date())
    if (stored === null) return vazia(200)
    // Também na reentrega: se o primeiro processamento não rodou, este o repete (processar é idempotente). Acima do teto, só o agendador.
    if (!overLimit) after(() => processEvent(stored.id))
    return vazia(200)
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'asaas_webhook_error', error: err instanceof Error ? err.name : 'unknown' }))
    return vazia(500)
  }
}
