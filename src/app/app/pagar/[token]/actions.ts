'use server'

import { isPublicToken, recordPublicView, checkPublicPayment, resolvePublicPage, type PublicPage } from '@/server/domain/platform/billing/public-page'
import { z } from '@/server/domain/errors'
import { LIMITS } from '@/server/auth/rate-limit-db'
import { dentroDoLimite } from './limite'

/** Resposta das ações da página: a página nova, ou o aviso de que o teto de chamadas foi passado. */
export type Resposta = { limited: false; page: PublicPage } | { limited: true }

const INDISPONIVEL: Resposta = { limited: false, page: { state: 'indisponivel' } }
const LIMITADO: Resposta = { limited: true }

/** O mês em foco vindo da tela: só a forma de UUID passa; quem confere se é deste token é o domínio. */
function focoDe(paymentId: unknown): { paymentId?: string } {
  return typeof paymentId === 'string' && z.uuid().safeParse(paymentId).success ? { paymentId } : {}
}

/** "Já paguei" e a conferência ao voltar para a aba: lê o mês em destaque no Asaas. Uma conferência por token a cada 20 s. */
export async function jaPaguei(token: string, paymentId?: string): Promise<Resposta> {
  if (typeof token !== 'string' || !isPublicToken(token)) return INDISPONIVEL
  const now = new Date()
  // O teto por token é 1 a cada 20 s; o por IP é o da página (um IP compartilhado não trava quem não tem relação).
  if (!(await dentroDoLimite(token, now, LIMITS.paymentCheck, 'pagar-check', LIMITS.paymentPage))) return LIMITADO
  return { limited: false, page: await checkPublicPayment(token, now, focoDe(paymentId)) }
}

/** Lê a página de novo (botão "Tentar de novo" quando o Asaas não respondeu). */
export async function recarregar(token: string, paymentId?: string): Promise<Resposta> {
  if (typeof token !== 'string' || !isPublicToken(token)) return INDISPONIVEL
  const now = new Date()
  if (!(await dentroDoLimite(token, now))) return LIMITADO
  return { limited: false, page: await resolvePublicPage(token, now, focoDe(paymentId)) }
}

/** Abre um mês em aberto como o destaque (a mensalidade seguinte, paga adiantada). */
export async function verMes(token: string, paymentId: string): Promise<Resposta> {
  if (typeof token !== 'string' || typeof paymentId !== 'string' || !isPublicToken(token)) return INDISPONIVEL
  const now = new Date()
  if (!(await dentroDoLimite(token, now))) return LIMITADO
  return { limited: false, page: await resolvePublicPage(token, now, { paymentId }) }
}

/** O cliente revelou o PIX ou abriu o boleto: só aqui o mês conta como visto (a prévia do link não executa isto). */
export async function revelouPagamento(token: string, paymentId: string): Promise<void> {
  if (typeof token !== 'string' || typeof paymentId !== 'string' || !isPublicToken(token)) return
  const now = new Date()
  if (!(await dentroDoLimite(token, now))) return
  await recordPublicView(token, paymentId, now)
}
