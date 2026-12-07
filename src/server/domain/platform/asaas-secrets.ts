import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { openSecret } from '@/server/auth/secret-box'
import { prisma } from '@/server/db/client'
import type { AsaasCreds } from '@/server/integrations'

/*
 * LEITURA da chave do Asaas em texto puro e conferência do token do webhook. Sem ator: quem chama é o domínio da cobrança
 * (a rotina, as ações dos admins e o webhook). Por isso só `src/server/domain/platform/billing/**` pode importar este arquivo
 * (o ESLint e o teste `asaas-secrets-imports.test.ts` conferem). O texto puro nunca sai daqui para tela, log, auditoria ou
 * erro. Selo que não abre vira `null` e o log traz só o nome do erro.
 */

/** O dado extra autenticado do selo da chave: abrir com outro valor falha. */
export const ASAAS_KEY_AAD = 'platform:asaas:api_key'

/** Chave e ambiente da conta Asaas; `null` se a integração está desconectada, sem chave ou se o selo não abre. */
export async function readAsaasCreds(): Promise<AsaasCreds | null> {
  const row = await prisma.billingSettings.findUnique({ where: { id: 1 }, select: { apiKeyEnc: true, environment: true, webhookStatus: true } })
  if (row === null || row.webhookStatus === 'DISCONNECTED' || row.apiKeyEnc === null) return null
  try {
    return { apiKey: openSecret(row.apiKeyEnc, ASAAS_KEY_AAD), environment: row.environment }
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'asaas_secret_unreadable', error: err instanceof Error ? err.name : 'unknown' }))
    return null
  }
}

/** SHA-256 em hex do `authToken` do webhook (é o que fica no banco). */
export function hashWebhookToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Confere o token do cabeçalho do webhook com o hash gravado, em tempo constante. `disconnected` quando a integração está
 * desconectada (o webhook responde 200 e descarta).
 */
export async function checkWebhookToken(token: string | null): Promise<'ok' | 'invalid' | 'disconnected'> {
  const row = await prisma.billingSettings.findUnique({ where: { id: 1 }, select: { webhookTokenHash: true, webhookStatus: true } })
  if (row === null || row.webhookStatus === 'DISCONNECTED' || row.webhookTokenHash === null) return 'disconnected'
  if (token === null || token === '') return 'invalid'
  const dado = Buffer.from(hashWebhookToken(token), 'utf8')
  const guardado = Buffer.from(row.webhookTokenHash, 'utf8')
  return dado.length === guardado.length && timingSafeEqual(dado, guardado) ? 'ok' : 'invalid'
}
