import 'server-only'
import { DomainError } from '@/server/domain/errors'
import type { AsaasCreds } from '@/server/integrations'
import { readAsaasCreds } from '../asaas-secrets'

/*
 * A chave do Asaas em texto, para os módulos de ação do domínio da cobrança. Nenhum arquivo fora de `billing/` importa este
 * (o ESLint e `tests/unit/asaas-secrets-imports.test.ts` conferem, como para `asaas-secrets`).
 */

/** As credenciais do Asaas conectado; sem conexão, `billing_not_connected`. */
export async function credsOrThrow(): Promise<AsaasCreds> {
  const creds = await readAsaasCreds()
  if (creds === null) throw new DomainError('conflict', 'O Asaas não está conectado.', { reason: 'billing_not_connected' })
  return creds
}
