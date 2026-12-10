import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { um } from '@/app/_lib/params'
import { requireCustomer } from '@/server/auth/guards'
import { metadataDaLoja } from '../../_lib/loja'

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metadataDaLoja((await params).slug, 'Agendar')
}

/** `/agendar` não é mais uma página: o agendar mora no Início. Leva para lá com a pré-seleção (`?pet=&servicos=&profissional=`) e a âncora. */
export default async function AgendarPage({ params, searchParams }: Props) {
  const { slug } = await params
  const sp = await searchParams
  await requireCustomer(slug, `/${slug}/agendar`)
  const query = new URLSearchParams()
  for (const chave of ['pet', 'servicos', 'profissional']) if (um(sp[chave]) !== '') query.set(chave, um(sp[chave]))
  const texto = query.toString()
  return redirect(`/${slug}${texto === '' ? '' : `?${texto}`}#agendar`)
}
