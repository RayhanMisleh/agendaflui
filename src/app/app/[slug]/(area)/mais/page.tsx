import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronRight, LayoutDashboard, LogOut, Store } from 'lucide-react'
import { requireCustomer } from '@/server/auth/guards'
import { getPersonAccount } from '@/server/auth/person-account'
import { getNotificationPreferences } from '@/server/domain/customers/preferences'
import { getCustomerLoyalty } from '@/server/domain/loyalty/ledger'
import { getStoreNiche } from '@/server/domain/settings/niche-settings'
import { Avatar, Card, SubmitButton } from '@/ui/components'
import { ClientePagina, maisItems, type MaisItem } from '@/ui/shells'
import { modulosDaLoja } from '../../_lib/modulos'
import { metadataDaLoja } from '../../_lib/loja'
import { sairDaLoja } from './actions'
import { AvisosForm } from './AvisosForm'

type Props = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metadataDaLoja((await params).slug, 'Mais')
}

function Linha({ item }: { item: MaisItem }) {
  const Icon = item.icon
  return (
    <li>
      <Link href={item.href} className="af-cl-menu__row">
        <span className="af-cl-menu__icon" aria-hidden="true">
          <Icon size={20} />
        </span>
        <span className="af-cl-menu__label">{item.label}</span>
        {item.detail ? <span className="af-cl-menu__detail af-tabular">{item.detail}</span> : null}
        <ChevronRight size={18} aria-hidden="true" className="af-cl-menu__chevron" />
      </Link>
    </li>
  )
}

/**
 * Mais: quem está entrando; o que é do cliente aqui (Meus horários, Meus pets em loja de pet shop, Prêmios com o saldo, com
 * Fidelidade ligada); a conta (Minha conta, trocar de loja com duas ou mais, abrir o painel para a equipe); os avisos por
 * e-mail, sair (de volta à entrada da loja) e excluir a conta nesta loja.
 */
export default async function MaisPage({ params }: Props) {
  const { slug } = await params
  const visit = await requireCustomer(slug, `/${slug}/mais`)
  const lendoModulos = modulosDaLoja(visit)
  const [modulos, pontos, nicho, avisos, conta] = await Promise.all([
    lendoModulos,
    lendoModulos.then(async (m) => (m.loyalty ? (await getCustomerLoyalty(visit.ctx, visit.customerId)).balance : null)),
    getStoreNiche(visit.ctx),
    getNotificationPreferences(visit.ctx),
    getPersonAccount(visit.person.userId, visit.store.businessId),
  ])
  const itens = maisItems(slug, { loyalty: modulos.loyalty, pets: nicho.petNiche, points: pontos })
  const extras: MaisItem[] = [
    ...(conta.stores.length >= 2 ? [{ href: '/conta#conta-lojas', label: 'Trocar de loja', icon: Store }] : []),
    ...(visit.isStaff ? [{ href: '/painel', label: 'Abrir painel', icon: LayoutDashboard }] : []),
  ]
  return (
    <ClientePagina title="Mais">
      <div className="af-cl-me">
        <Avatar name={visit.person.name} size="lg" />
        <div className="af-cl-me__who">
          <p className="af-cl-me__name">{visit.person.name}</p>
          <p className="af-cl-me__email">{visit.person.email}</p>
        </div>
      </div>
      <nav aria-label="Nesta loja" className="af-cl-menu-group">
        <ul className="af-cl-menu">
          {itens.meus.map((item) => (
            <Linha key={item.href} item={item} />
          ))}
        </ul>
      </nav>
      <nav aria-label="Sua conta" className="af-cl-menu-group">
        <ul className="af-cl-menu">
          {[...itens.conta, ...extras].map((item) => (
            <Linha key={item.href} item={item} />
          ))}
        </ul>
      </nav>
      <Card as="section" aria-labelledby="mais-avisos">
        <h2 id="mais-avisos" className="af-cl-section">
          Avisos por e-mail
        </h2>
        <AvisosForm slug={slug} emailAppointments={avisos.emailAppointments} emailMarketing={avisos.emailMarketing} />
      </Card>
      <div className="af-cl-mais__foot">
        <form action={sairDaLoja.bind(null, slug)}>
          <SubmitButton variant="ghost" icon={<LogOut size={18} />}>
            Sair
          </SubmitButton>
        </form>
        <Link href={`/${slug}/mais/excluir`} className="af-cl-danger-link">
          Excluir minha conta nesta loja
        </Link>
      </div>
    </ClientePagina>
  )
}
