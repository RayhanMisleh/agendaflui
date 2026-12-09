'use server'
import { redirect } from 'next/navigation'
import { erroDeCampo, feito, ler, type Campos } from '@/app/_lib/campos'
import type { FormState } from '@/app/_lib/form-state'
import { AuthError } from '@/server/auth/actor'
import { APP_COOKIE, clearSessionCookie, readCookie, readStoreVisit } from '@/server/auth/guards'
import { logout } from '@/server/auth/session'
import { deleteStoreAccount } from '@/server/auth/store-leave'
import { DomainError } from '@/server/domain/errors'
import { updateNotificationPreferences } from '@/server/domain/customers/preferences'
import { clienteAction } from '../../_lib/acao'
import { atualizarLoja } from '../../_lib/revalidar'

/*
 * Ações de Mais. O cliente e a pessoa vêm sempre da sessão (`clienteAction`): nenhum id é lido do formulário. Avisos mexem só
 * no cadastro do cliente desta loja; excluir apaga a conta SÓ nesta loja e confirma a identidade (senha, ou "excluir").
 */

export const salvarAvisos = clienteAction(
  (fd) => ler(fd, [], ['emailAppointments', 'emailMarketing']),
  async (v, c) => {
    await updateNotificationPreferences(v.ctx, { emailAppointments: c.emailAppointments === 'on', emailMarketing: c.emailMarketing === 'on' })
    atualizarLoja()
    return 'Avisos salvos.'
  },
  (mensagem, c) => feito(mensagem, c),
)

export const excluirConta = clienteAction(
  // A tela mostra só um dos dois campos (senha, ou "excluir" para quem entra pelo Google): o erro vai no que ela mostra.
  (fd): Campos => ({ ...ler(fd, ['password', 'confirm']), campo: fd.has('password') ? 'password' : 'confirm' }),
  async (v, c) => {
    const token = (await readCookie(APP_COOKIE)) ?? ''
    if ((c.password ?? '') === '' && (c.confirm ?? '').trim() === '') throw erroDeCampo(c.campo ?? 'confirm', c.campo === 'password' ? 'Digite sua senha para excluir.' : 'Confirme para excluir.')
    try {
      const r = await deleteStoreAccount(
        {
          userId: v.person.userId,
          businessId: v.store.businessId,
          customerId: v.customerId,
          password: c.password ?? '',
          confirm: c.confirm ?? '',
          sessionToken: token,
        },
        { ...(v.ctx.request.ip ? { ip: v.ctx.request.ip } : {}), ...(v.ctx.request.userAgent ? { userAgent: v.ctx.request.userAgent } : {}) },
        v.ctx.clock(),
      )
      // A pessoa foi apagada junto: a sessão não existe mais e o cookie some também.
      if (r.personDeleted) await clearSessionCookie(APP_COOKIE)
      return r.nextPath
    } catch (err) {
      if (err instanceof AuthError) throw new DomainError('conflict', err.message, { reason: 'rate_limited' })
      throw err
    }
  },
  (proximo): FormState<Record<string, string>> => redirect(proximo),
)

/**
 * Sair, pelo Mais da loja: encerra a sessão e volta à entrada DESTA loja (com a marca e as abas Entrar/Criar conta dela), não à
 * entrada geral do Agenda Flui. A loja vem da visita conferida, nunca só do texto do endereço.
 */
export async function sairDaLoja(slug: string): Promise<void> {
  // Lê a visita sem redirecionar: sair encerra a sessão em qualquer caso (mesmo se o cadastro foi desativado no meio).
  const visita = await readStoreVisit(slug)
  const token = await readCookie(APP_COOKIE)
  if (token) await logout(token)
  await clearSessionCookie(APP_COOKIE)
  redirect(visita.kind === 'unavailable' ? '/entrar' : `/${visita.kind === 'customer' ? visita.store.slug : slug}/entrar`)
}
