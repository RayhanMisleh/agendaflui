import type { Metadata } from 'next'
import { isPublicToken, resolvePublicPage } from '@/server/domain/platform/billing/public-page'
import { dentroDoLimite } from './limite'
import { PaginaPagamento } from './PaginaPagamento'

// Página pessoal por link: nunca em cache, nunca indexada, e o endereço não vai no cabeçalho `Referer` de quem sai dela.
export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Pagamento da mensalidade',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

type Props = { params: Promise<{ token: string }> }

export default async function PaginaPagar({ params }: Props) {
  const { token } = await params
  // Token malformado nem chega ao banco (nem ao limite de chamadas): é a mesma tela de qualquer link que não vale.
  if (!isPublicToken(token)) return <PaginaPagamento token="" inicial={{ state: 'indisponivel' }} />
  const now = new Date()
  if (!(await dentroDoLimite(token, now))) return <PaginaPagamento token={token} inicial={null} />
  return <PaginaPagamento token={token} inicial={await resolvePublicPage(token, now)} />
}
