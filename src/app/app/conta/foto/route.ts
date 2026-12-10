import { AuthError } from '@/server/auth/actor'
import { requirePerson } from '@/server/auth/guards'
import { setPersonPhoto } from '@/server/auth/person-photo'
import { DomainError } from '@/server/domain/errors'
import { CABECALHOS, MAX_ARQUIVO, lerCorpo, lerFormulario, mesmaOrigem, para } from '@/app/_lib/upload-multipart'

/** Só as duas telas que têm o envio: Minha conta e o Mais de uma loja. Qualquer outro `destino` volta a Minha conta. */
const TELA_MAIS = /^\/[a-z0-9-]+\/mais$/

/**
 * Envia (ou, com `intent=remove`, remove) a foto da pessoa da SESSÃO: o formulário nunca diz de quem é a foto. POST multipart
 * que funciona sem JavaScript e volta à tela de origem (`destino`) com `?foto=ok` ou `?foto=<código>`. Só do mesmo host.
 */
export async function POST(request: Request): Promise<Response> {
  const sessao = await requirePerson()
  if (!mesmaOrigem(request)) return new Response(null, { status: 403, headers: CABECALHOS })
  const corpo = await lerCorpo(request)
  const form = corpo === null ? null : await lerFormulario(request, corpo)
  const destino = form?.get('destino')
  const tela = typeof destino === 'string' && TELA_MAIS.test(destino) ? destino : '/conta'
  const volta = (codigo: string) => para(`${tela}?foto=${codigo}`)
  if (corpo === null) return volta('too_large')
  if (form === null) return volta('no_file')
  try {
    if (form.get('intent') === 'remove') {
      await setPersonPhoto(sessao.user.id, null, new Date())
      return volta('removed')
    }
    const arquivo = form.get('file')
    if (!(arquivo instanceof File) || arquivo.size === 0) return volta('no_file')
    if (arquivo.size > MAX_ARQUIVO) return volta('too_large')
    await setPersonPhoto(sessao.user.id, { bytes: new Uint8Array(await arquivo.arrayBuffer()) }, new Date())
    return volta('ok')
  } catch (err) {
    if (err instanceof AuthError) return volta('rate_limited')
    if (!(err instanceof DomainError)) throw err
    return volta(typeof err.details?.imageCode === 'string' ? err.details.imageCode : 'refused')
  }
}
