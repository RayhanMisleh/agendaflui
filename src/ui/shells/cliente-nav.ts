import { Ellipsis, History, House, LayoutDashboard, LifeBuoy, Scissors, ShoppingBag, Store, UserRound, type LucideIcon } from 'lucide-react'
import { isNavActive, type NavItem } from './nav'

/**
 * Navegação da área do cliente: Início, Serviços, Loja (só com o módulo Loja ligado) e Mais. `pathname` é o endereço atual (com
 * a loja): o item ativo sai dele. Serviços vale também para `/agendar`, o endereço antigo dos passos. "Mais" vale para tudo o que
 * não é Início, Serviços nem Loja (horários, pets, prêmios...), porque essas telas moram nele ou partem do Início. Nas telas de
 * fluxo (boas-vindas) nenhum item fica marcado.
 */
export function clienteNav(slug: string, i: { store: boolean }, pathname: string): NavItem[] {
  const base = `/${slug}`
  const inicio = isNavActive(pathname, base, true)
  const servicos = isNavActive(pathname, `${base}/servicos`) || isNavActive(pathname, `${base}/agendar`)
  const loja = i.store && isNavActive(pathname, `${base}/loja`)
  const naLoja = isNavActive(pathname, base)
  const itens: NavItem[] = [
    { href: base, label: 'Início', shortLabel: 'Início', icon: House, exact: true, active: inicio },
    { href: `${base}/servicos`, label: 'Serviços', shortLabel: 'Serviços', icon: Scissors, active: servicos },
  ]
  if (i.store) itens.push({ href: `${base}/loja`, label: 'Loja', shortLabel: 'Loja', icon: ShoppingBag, active: loja })
  itens.push({ href: `${base}/mais`, label: 'Mais', shortLabel: 'Mais', icon: Ellipsis, active: naLoja && !inicio && !servicos && !loja && !clienteImersivo(slug, pathname) })
  return itens
}

export type MaisItem = { href: string; label: string; icon: LucideIcon; /** Abre em outra aba (links para fora do app). */ external?: boolean }

/** Endereço das dúvidas do site do Agenda Flui. */
export const SUPORTE_URL = 'https://agendaflui.com.br/#duvidas'

/**
 * O que o "Mais" lista, num menu só: Histórico de horários (abre em Anteriores), Minha conta, Trocar de loja (cliente de duas ou
 * mais lojas), Abrir painel (equipe) e Suporte (o site, em outra aba).
 */
export function maisItems(slug: string, i: { lojas: boolean; equipe: boolean }): MaisItem[] {
  return [
    { href: `/${slug}/horarios?ver=anteriores`, label: 'Histórico de horários', icon: History },
    { href: '/conta', label: 'Minha conta', icon: UserRound },
    ...(i.lojas ? [{ href: '/conta#conta-lojas', label: 'Trocar de loja', icon: Store }] : []),
    ...(i.equipe ? [{ href: '/painel', label: 'Abrir painel', icon: LayoutDashboard }] : []),
    { href: SUPORTE_URL, label: 'Suporte', icon: LifeBuoy, external: true },
  ]
}

/**
 * Telas de fluxo (boas-vindas): sem a navegação da base, para a barra "Continuar" ocupar o lugar dela. Os passos de Serviços e o
 * remarcar ficam com a navegação. Decidido pelo endereço, na moldura do layout, que não remonta ao navegar.
 */
export function clienteImersivo(slug: string, pathname: string): boolean {
  return isNavActive(pathname, `/${slug}/boas-vindas`)
}
