import type { ReactNode } from 'react'
import { notFound, redirect } from 'next/navigation'
import { readStoreVisit } from '@/server/auth/guards'
import { carregarLoja } from '../../_lib/loja'

type Props = { params: Promise<{ slug: string }>; children: ReactNode }

/**
 * Quem não é cliente (visitante, pessoa sem vínculo) vai para os serviços da página pública da loja, que é o destino do link
 * de banner que o painel sugere (o endereço sai do cadastro, nunca do texto da URL). Fica no layout, acima do `loading.tsx`,
 * para o redirect continuar 307 (dentro do esqueleto ele sairia em streaming e perderia o `#servicos`).
 */
export default async function ServicosLayout({ params, children }: Props) {
  const { slug } = await params
  const visit = await readStoreVisit(slug)
  if (visit.kind !== 'customer') {
    const loja = await carregarLoja(slug)
    if (!loja) notFound()
    redirect(`/${loja.ref.slug}#servicos`)
  }
  return children
}
