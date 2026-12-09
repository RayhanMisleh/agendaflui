import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { readStoreVisit } from '@/server/auth/guards'
import { um } from '@/app/_lib/params'
import { safeReturnPath } from '@/shared/return-path'
import { metadataDaLoja } from '../../../_lib/loja'
import { CadastroQuiz } from '../CadastroQuiz'

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metadataDaLoja((await params).slug, 'Criar conta')
}

/**
 * Último passo do cadastro (WhatsApp), em rota própria: a ação do código abre a sessão e traz para cá, longe de `/cadastro`,
 * que manda embora quem já é cliente. Só para o cliente desta loja; sem sessão vai para Entrar, e quem não é cliente, para a
 * página da loja. Loja indisponível: a moldura (`layout`) já mostra a tela própria.
 */
export default async function CadastroWhatsappPage({ params, searchParams }: Props) {
  const { slug } = await params
  const volta = safeReturnPath(slug, um((await searchParams).volta))
  const visita = await readStoreVisit(slug)
  if (visita.kind === 'unavailable') return null
  const consulta = volta ? `?volta=${encodeURIComponent(volta)}` : ''
  if (visita.kind === 'anonymous') redirect(`/${slug}/entrar${consulta}`)
  if (visita.kind === 'visitor') redirect(`/${slug}${consulta}`)
  return <CadastroQuiz slug={slug} volta={volta} inicio="whatsapp" />
}
