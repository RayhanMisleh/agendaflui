import Link from 'next/link'
import { CalendarPlus, Gift } from 'lucide-react'
import type { CustomerHome } from '@/server/domain/scheduling/customer-home'
import type { Storefront } from '@/server/domain/storefront/storefront'
import { pointsText } from '@/shared/terms'
import { Carrossel, LinkButton } from '@/ui/components'
import { AgendarDeNovo } from './AgendarDeNovo'
import { Banners } from './Banners'
import { PremioDoInicio } from './PremioDoInicio'
import { ProximoHorario } from './ProximoHorario'
import { Secao } from './Secao'
import { SeusPets } from './SeusPets'

/**
 * O Início do cliente, de cima para baixo: a saudação (com a pílula dos pontos), os banners, os prêmios, os pets e, por último, o
 * próximo horário, com "De novo" e "Agendar horário", que levam à tela Serviços (`/servicos`, onde se agenda). Cada bloco só aparece quando
 * tem o que mostrar (módulo ligado, nicho pet, dado). Não há nada de outro cliente aqui: o domínio só entrega o que é dele.
 */
export function Inicio({
  slug,
  home,
  storefront,
  today,
}: {
  slug: string
  home: CustomerHome
  storefront: Pick<Storefront, 'petNiche'>
  today: string
}) {
  const saldo = home.points ?? 0
  return (
    <div className="af-cl-home">
      <header className="af-cl-hello">
        <h2 className="af-cl-greeting">Oi, {home.firstName}</h2>
        {home.points !== null ? (
          <Link href={`/${slug}/premios`} className="af-cl-ptspill">
            <Gift size={16} aria-hidden="true" />
            <span className="af-tabular">{pointsText(home.points)}</span>
          </Link>
        ) : null}
      </header>
      <Banners slug={slug} banners={home.banners} />
      {home.points !== null && home.prizes.length > 0 ? (
        <Secao id="premios" title="Prêmios" more={{ href: `/${slug}/premios`, label: 'Ver tudo' }}>
          <Carrossel
            label="Prêmios"
            variant="card"
            items={home.prizes.map((p) => ({ key: p.id, label: p.name, content: <PremioDoInicio slug={slug} prize={p} balance={saldo} /> }))}
          />
        </Secao>
      ) : null}
      {storefront.petNiche ? <SeusPets slug={slug} pets={home.pets} /> : null}
      {home.next ? <ProximoHorario slug={slug} next={home.next} today={today} total={home.upcomingCount} /> : null}
      {home.rebook ? <AgendarDeNovo slug={slug} rebook={home.rebook} /> : null}
      <LinkButton href={`/${slug}/servicos`} variant="ghost" icon={<CalendarPlus size={18} />}>
        {home.next ? 'Agendar outro horário' : 'Agendar horário'}
      </LinkButton>
    </div>
  )
}
