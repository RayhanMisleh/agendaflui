import Link from 'next/link'
import { Card } from '@/ui/components'

/** "Excluir minha conta nesta loja", uma linha por loja: cada link leva à confirmação da loja. */
export function ExcluirLojaSecao({ stores }: { stores: { businessId: string; slug: string; name: string }[] }) {
  return (
    <Card as="section" aria-labelledby="conta-excluir" className="af-conta__card">
      <h2 id="conta-excluir" className="af-section__title">
        Excluir conta
      </h2>
      <ul className="af-conta__list">
        {stores.map((l) => (
          <li key={l.businessId}>
            <Link href={`/${l.slug}/mais/excluir`} className="af-conta__danger-link">
              Excluir minha conta nesta loja{stores.length > 1 ? `: ${l.name}` : ''}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
