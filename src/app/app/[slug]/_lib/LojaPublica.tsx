import { MapPin, MessageCircle, Phone } from 'lucide-react'
import type { StorePerson } from '@/server/auth/customer-access'
import type { Storefront } from '@/server/domain/storefront/storefront'
import { Avatar, Bubbles, LinkButton } from '@/ui/components'
import { cx } from '@/ui/components/cx'
import { mapsUrl } from '@/shared/maps-link'
import { formatMoney } from '@/ui/format'
import { ServiceIcon } from '@/ui/service-icon'
import { FeitoCom } from '@/ui/shells'
import { LOJA_DESATIVADA } from './mensagens'
import { UsarMinhaConta } from './UsarMinhaConta'

export type LojaPublicaVisit =
  | { kind: 'anonymous' }
  | {
      kind: 'visitor'
      person: StorePerson
      isStaff: boolean
      blocked: boolean
    }

/**
 * A página pública da loja (`/<slug>` sem ser cliente): capa, nome, contato, serviços com o preço "a partir de" e o prazo para
 * mudar um horário. As ações ficam fixas no pé do celular: visitante anônimo vê Agendar e Entrar; quem entrou mas ainda não é
 * cliente vê o cartão "Usar minha conta nesta loja" (abrir a página nunca cria ninguém); conta desativada vê o aviso.
 */
export function LojaPublica(p: {
  slug: string
  brand: {
    name: string
    logoUrl: string | null
    symbolUrl: string | null
    loginImageUrl: string | null
  }
  storefront: Storefront
  visit: LojaPublicaVisit
  /** Caminho de volta já validado (`safeReturnPath`), para depois de entrar ou usar a conta. */
  volta: string | null
}) {
  const { brand, storefront: s, visit } = p
  const agendar = `/${p.slug}/agendar`
  const voltaOuAgendar = p.volta ?? agendar
  // O símbolo é quadrado e cabe no círculo; o logo, quase sempre largo, só entra sem ele.
  const logo = brand.symbolUrl ?? brand.logoUrl
  const blocked = visit.kind === 'visitor' && visit.blocked
  return (
    <main id="conteudo" tabIndex={-1} className="af-cl-public" aria-labelledby="loja-nome">
      <section className="af-cl-cover">
        {brand.loginImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a imagem vem do armazenamento da conta
          <img src={brand.loginImageUrl} alt="" className="af-cl-cover__image" />
        ) : (
          <Bubbles on="brand" count={4} />
        )}
      </section>
      <div className="af-cl-public__body">
        <div className="af-cl-public__head">
          <div className="af-cl-public__logo">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a logo vem do armazenamento da conta
              <img src={logo} alt="" />
            ) : (
              <Avatar name={brand.name} size="lg" />
            )}
          </div>
          <div className="af-cl-public__id">
            <h1 id="loja-nome" className="af-cl-public__name">
              {brand.name}
            </h1>
            <ul className="af-cl-contact">
              {s.address ? (
                <li>
                  <MapPin size={18} aria-hidden="true" />
                  <span>{s.address}</span>
                </li>
              ) : null}
              {s.phone ? (
                <li>
                  <Phone size={18} aria-hidden="true" />
                  <a href={s.phone.href}>{s.phone.label}</a>
                  {s.phone.whatsappHref ? (
                    <a href={s.phone.whatsappHref} target="_blank" rel="noopener noreferrer" className="af-cl-contact__wa">
                      <MessageCircle size={16} aria-hidden="true" />
                      WhatsApp
                    </a>
                  ) : null}
                </li>
              ) : null}
            </ul>
          </div>
          <div className="af-cl-public__actions">
            {visit.kind === 'anonymous' ? (
              <>
                <LinkButton href={`/${p.slug}/entrar?volta=${encodeURIComponent(agendar)}`} variant="primary" size="lg">
                  Agendar
                </LinkButton>
                <LinkButton href={`/${p.slug}/entrar${p.volta ? `?volta=${encodeURIComponent(p.volta)}` : ''}`} variant="secondary" size="lg">
                  Entrar
                </LinkButton>
              </>
            ) : (
              <>
                {visit.isStaff ? (
                  <LinkButton href="/painel" variant="secondary" size="lg">
                    Abrir painel
                  </LinkButton>
                ) : null}
                <LinkButton href="/conta" variant="ghost" size="lg">
                  Minha conta
                </LinkButton>
              </>
            )}
          </div>
        </div>

        {visit.kind === 'visitor' && !blocked ? (
          <UsarMinhaConta slug={p.slug} volta={voltaOuAgendar} person={visit.person} label="Usar minha conta e agendar" />
        ) : null}
        {blocked ? (
          <p role="alert" className="af-cl-notice">
            {LOJA_DESATIVADA}
          </p>
        ) : null}

        <section id="servicos" className="af-cl-services" aria-labelledby="servicos-titulo">
          <h2 id="servicos-titulo" className="af-cl-section">
            Serviços
          </h2>
          {s.services.length === 0 ? (
            <p className="af-cl-muted">A loja ainda não publicou os serviços. Fale com ela para agendar.</p>
          ) : (
            <ul className="af-cl-services__list">
              {s.services.map((v) => (
                <li key={v.id} className="af-cl-service">
                  <span className={cx('af-cl-service__icon', v.imageUrl && 'af-cl-service__icon--photo')}>
                    {v.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- a foto vem do armazenamento da conta; sem otimização aqui
                      <img src={v.imageUrl} alt="" className="af-cl-service__photo" />
                    ) : (
                      <ServiceIcon name={v.icon} size={20} />
                    )}
                  </span>
                  <span className="af-cl-service__main">
                    <span className="af-cl-service__name">
                      {v.name}
                      {v.clubOnly ? <span className="af-cl-pill">Clube</span> : null}
                    </span>
                    {v.description ? <span className="af-cl-service__desc">{v.description}</span> : null}
                    <span className="af-cl-service__meta">{v.durationLabel}</span>
                  </span>
                  <span className="af-cl-service__price">
                    {v.from?.varies ? <span className="af-cl-service__from">a partir de </span> : null}
                    {v.from ? formatMoney(v.from.cents) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {s.units.length > 0 ? (
          <section id="unidades" className="af-cl-services" aria-labelledby="unidades-titulo">
            <h2 id="unidades-titulo" className="af-cl-section">
              Nossas unidades
            </h2>
            <ul className="af-cl-units">
              {s.units.map((u) => (
                <li key={u.id} className="af-cl-unit af-cl-unit--static">
                  <span className="af-cl-unit__name">{u.name}</span>
                  {u.addressLabel !== '' ? (
                    <a className="af-cl-unit__line" href={mapsUrl(u.addressLabel)} target="_blank" rel="noopener noreferrer">
                      <MapPin size={14} aria-hidden="true" />
                      {u.addressLabel}
                    </a>
                  ) : null}
                  {u.phoneLabel ? (
                    <span className="af-cl-unit__line">
                      <Phone size={14} aria-hidden="true" />
                      {u.phoneLabel}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <p className="af-cl-muted af-cl-public__rule">Prazo para mudar um horário: {s.rules.changeWindowLabel}.</p>
        <FeitoCom />
      </div>
    </main>
  )
}
