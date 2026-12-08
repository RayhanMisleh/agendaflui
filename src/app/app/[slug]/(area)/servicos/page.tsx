import { notFound, redirect } from 'next/navigation'
import { carregarLoja } from '../../_lib/loja'

type Props = { params: Promise<{ slug: string }> }

/**
 * `/<slug>/servicos`: os serviços moram no Início (cliente) e na página da loja (visitante). O endereço existe porque é o
 * exemplo de link de banner que o painel sugere; leva ao bloco de serviços da loja (só de uma loja que existe: o endereço de
 * destino sai do cadastro, nunca do texto da URL).
 */
export default async function ServicosPage({ params }: Props) {
  const loja = await carregarLoja((await params).slug)
  if (!loja) notFound()
  redirect(`/${loja.ref.slug}#servicos`)
}
