import Link from 'next/link'
import { ChevronRight, Crown } from 'lucide-react'
import type { RebookSuggestion } from '@/server/domain/scheduling/customer-home'
import type { StorefrontService } from '@/server/domain/storefront/storefront'
import { ServiceArt } from '@/ui/components'
import { formatMoney } from '@/ui/format'
import { AgendarDeNovo } from './AgendarDeNovo'
import { Secao } from './Secao'

/** "R$ 50,00" ou "a partir de R$ 50,00" (o preço muda com o porte). */
export function precoDoServico(from: StorefrontService['from']): string | null {
  if (!from) return null
  return `${from.varies ? 'a partir de ' : ''}${formatMoney(from.cents)}`
}

/**
 * "Agende um serviço": a sugestão de repetir o último atendimento (se houver) e um cartão por serviço da loja, com a capa do
 * ícone na cor da loja, nome, duração, preço e o selo do Clube. Tocar abre o Agendar já com o serviço escolhido.
 */
export function Servicos({ slug, services, rebook }: { slug: string; services: StorefrontService[]; rebook: RebookSuggestion | null }) {
  if (services.length === 0 && !rebook) return null
  return (
    <Secao id="servicos" title="Agende um serviço">
      {rebook ? <AgendarDeNovo slug={slug} rebook={rebook} /> : null}
      {services.length > 0 ? (
        <ul className="af-cl-svcs">
          {services.map((s) => {
            const preco = precoDoServico(s.from)
            return (
              <li key={s.id}>
                <Link href={`/${slug}/agendar?servicos=${s.id}`} className="af-cl-svc">
                  <ServiceArt icon={s.icon} />
                  {s.clubOnly ? (
                    <span className="af-cl-svc__club">
                      <Crown size={12} aria-hidden="true" />
                      Clube
                    </span>
                  ) : null}
                  <span className="af-cl-svc__body">
                    <span className="af-cl-svc__name">{s.name}</span>
                    <span className="af-cl-svc__meta">
                      <span>{s.durationLabel}</span>
                      {preco ? <span className="af-cl-svc__price af-tabular">{preco}</span> : null}
                    </span>
                  </span>
                  <span className="af-cl-svc__go">
                    Agendar
                    <ChevronRight size={16} aria-hidden="true" />
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      ) : null}
    </Secao>
  )
}
