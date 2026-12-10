import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronRight, ExternalLink, LogOut } from 'lucide-react'
import { requireCustomer } from '@/server/auth/guards'
import { getPersonAccount } from '@/server/auth/person-account'
import { Avatar, SubmitButton } from '@/ui/components'
import { ClientePagina, maisItems, type MaisItem } from '@/ui/shells'
import { metadataDaLoja } from '../../_lib/loja'
import { sairDaLoja } from './actions'

type Props = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metadataDaLoja((await params).slug, 'Mais')
}

const SITE = 'https://agendaflui.com.br'

function Linha({ item }: { item: MaisItem }) {
  const Icon = item.icon
  return (
    <li>
      <Link href={item.href} className="af-cl-menu__row" {...(item.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
        <span className="af-cl-menu__icon" aria-hidden="true">
          <Icon size={20} />
        </span>
        <span className="af-cl-menu__label">
          {item.label}
          {item.external ? <span className="af-sr"> (abre em outra aba)</span> : null}
        </span>
        {item.external ? <ExternalLink size={16} aria-hidden="true" className="af-cl-menu__chevron" /> : <ChevronRight size={18} aria-hidden="true" className="af-cl-menu__chevron" />}
      </Link>
    </li>
  )
}

/**
 * Mais: quem está entrando e um menu só (Histórico de horários, Minha conta, Trocar de loja com duas ou mais, Abrir painel para a
 * equipe, Suporte). No pé, Sair (de volta à entrada da loja) e o aviso dos termos.
 */
export default async function MaisPage({ params }: Props) {
  const { slug } = await params
  const visit = await requireCustomer(slug, `/${slug}/mais`)
  const conta = await getPersonAccount(visit.person.userId, visit.store.businessId)
  const itens = maisItems(slug, { lojas: conta.stores.length >= 2, equipe: visit.isStaff })
  return (
    <ClientePagina
      title="Mais"
      rodape={
        <p className="af-cl-legal">
          Ao usar, você concorda com os{' '}
          <a href={`${SITE}/termos`} target="_blank" rel="noopener noreferrer">
            Termos de uso
          </a>{' '}
          e a{' '}
          <a href={`${SITE}/privacidade`} target="_blank" rel="noopener noreferrer">
            Política de privacidade
          </a>
          .
        </p>
      }
    >
      <div className="af-cl-me">
        <Avatar name={visit.person.name} size="lg" />
        <div className="af-cl-me__who">
          <p className="af-cl-me__name">{visit.person.name}</p>
          <p className="af-cl-me__email">{visit.person.email}</p>
        </div>
      </div>
      <nav aria-label="Mais opções" className="af-cl-menu-group">
        <ul className="af-cl-menu">
          {itens.map((item) => (
            <Linha key={item.href} item={item} />
          ))}
        </ul>
      </nav>
      <form action={sairDaLoja.bind(null, slug)} className="af-cl-mais__foot">
        <SubmitButton variant="secondary" size="lg" icon={<LogOut size={18} />}>
          Sair
        </SubmitButton>
      </form>
    </ClientePagina>
  )
}
