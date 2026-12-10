import type { ReactNode } from 'react'
import Link from 'next/link'
import { Gift, PawPrint } from 'lucide-react'
import type { CustomerHome } from '@/server/domain/scheduling/customer-home'
import type { Storefront } from '@/server/domain/storefront/storefront'
import { pointsText } from '@/shared/terms'
import { Carrossel, LinkButton } from '@/ui/components'
import { AgendarCascata } from '../agendar/AgendarCascata'
import { LevarAoAgendar } from '../agendar/LevarAoAgendar'
import type { CascataPreparada } from '../agendar/preparar'
import { AgendarDeNovo } from './AgendarDeNovo'
import { Banners } from './Banners'
import { PremioDoInicio } from './PremioDoInicio'
import { ProximoHorario } from './ProximoHorario'
import { Secao } from './Secao'
import { SeusPets } from './SeusPets'

/**
 * O Início do cliente, de cima para baixo: a saudação (com a pílula dos pontos), os banners, os prêmios, os pets e, por último, o
 * Agendar (o próximo horário, "De novo" e a cascata de escolhas; `#agendar` e `#servicos` rolam até ele). Cada bloco só aparece quando
 * tem o que mostrar (módulo ligado, nicho pet, dado). Não há nada de outro cliente aqui: o domínio só entrega o que é dele.
 */
export function Inicio({
  slug,
  home,
  storefront,
  today,
  cascata,
  pedido,
  agenda,
}: {
  slug: string
  home: CustomerHome
  storefront: Pick<Storefront, 'petNiche'>
  today: string
  cascata: CascataPreparada
  /** Número do último toque em "De novo" (`?r=`): muda a cada toque e recomeça a cascata. */
  pedido: string
  /** A Google Agenda na comemoração de "Horário marcado". */
  agenda: ReactNode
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
      <Secao id="agendar" title="Agendar">
        {/* A âncora de antes (`#servicos`, de /servicos) continua valendo: leva ao Agendar. */}
        <span id="servicos" className="af-cl-anchor" />
        {home.next ? <ProximoHorario slug={slug} next={home.next} today={today} total={home.upcomingCount} /> : null}
        {cascata.semPets ? (
          <div className="af-cl-invite">
            <LevarAoAgendar />
            <span className="af-cl-invite__icon" aria-hidden="true">
              <PawPrint size={26} />
            </span>
            <p className="af-cl-invite__text">Cadastre seu pet para escolher o serviço e o horário.</p>
            <LinkButton href={`/${slug}/boas-vindas?volta=${encodeURIComponent(`/${slug}`)}`} variant="primary" size="lg">
              Cadastre seu pet
            </LinkButton>
          </div>
        ) : (
          <>
            {home.rebook ? <AgendarDeNovo slug={slug} rebook={home.rebook} /> : null}
            <AgendarCascata
              // A pré-seleção do endereço muda, ou o "De novo" é tocado outra vez: recomeça a cascata com ela.
              key={`${JSON.stringify(cascata.inicial)}|${pedido}`}
              slug={slug}
              today={today}
              pets={cascata.pets}
              modo="novo"
              inicial={cascata.inicial}
              recolhida={home.next !== null}
              aberta={cascata.preselecionada}
              agenda={agenda}
            />
          </>
        )}
      </Secao>
    </div>
  )
}
