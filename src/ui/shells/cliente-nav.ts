import { CalendarClock, Ellipsis, Gift, House, PawPrint, ShoppingBag, UserRound, type LucideIcon } from 'lucide-react'
import { pointsText } from '@/shared/terms'
import { isNavActive, type NavItem } from './nav'

/**
 * Navegação da área do cliente: Início, Loja (só com o módulo Loja ligado) e Mais. `pathname` é o endereço atual (com a
 * loja): o item ativo sai dele. "Mais" vale para tudo o que não é Início nem Loja (horários, pets, prêmios, agendar...), porque
 * essas telas moram nele ou partem do Início.
 */
export function clienteNav(slug: string, i: { store: boolean }, pathname: string): NavItem[] {
  const base = `/${slug}`
  const inicio = isNavActive(pathname, base, true)
  const loja = i.store && isNavActive(pathname, `${base}/loja`)
  const naLoja = isNavActive(pathname, base)
  const itens: NavItem[] = [{ href: base, label: 'Início', shortLabel: 'Início', icon: House, exact: true, active: inicio }]
  if (i.store) itens.push({ href: `${base}/loja`, label: 'Loja', shortLabel: 'Loja', icon: ShoppingBag, active: loja })
  itens.push({ href: `${base}/mais`, label: 'Mais', shortLabel: 'Mais', icon: Ellipsis, active: naLoja && !inicio && !loja })
  return itens
}

export type MaisItem = { href: string; label: string; icon: LucideIcon; /** Texto à direita (o saldo de pontos). */ detail?: string }

/**
 * O que o "Mais" lista, em dois grupos. Primeiro o que é do cliente nesta loja: Meus horários (sempre), Meus pets (loja de
 * pet shop) e Prêmios (módulo Fidelidade, com o saldo à direita). Depois a conta: Minha conta. Módulo desligado some.
 */
export function maisItems(slug: string, i: { loyalty: boolean; pets: boolean; points?: number | null }): { meus: MaisItem[]; conta: MaisItem[] } {
  const meus: MaisItem[] = [{ href: `/${slug}/horarios`, label: 'Meus horários', icon: CalendarClock }]
  if (i.pets) meus.push({ href: `/${slug}/pets`, label: 'Meus pets', icon: PawPrint })
  if (i.loyalty) meus.push({ href: `/${slug}/premios`, label: 'Prêmios', icon: Gift, ...(typeof i.points === 'number' ? { detail: pointsText(i.points) } : {}) })
  return { meus, conta: [{ href: '/conta', label: 'Minha conta', icon: UserRound }] }
}

/**
 * Telas de fluxo (agendar, boas-vindas, remarcar): sem a navegação da base, para a barra "Continuar" ocupar o lugar dela.
 * A tela de sucesso (`/agendar/feito/<id>`) não é de fluxo: o cliente chega ao fim e a navegação volta. Decidido pelo
 * endereço, na moldura do layout, que não remonta ao navegar.
 */
export function clienteImersivo(slug: string, pathname: string): boolean {
  const base = `/${slug}`
  if (isNavActive(pathname, `${base}/agendar/feito`)) return false
  if (isNavActive(pathname, `${base}/agendar`) || isNavActive(pathname, `${base}/boas-vindas`)) return true
  if (!isNavActive(pathname, `${base}/horarios`)) return false
  const [, , id, tela] = pathname.slice(base.length).split('/')
  return Boolean(id) && tela === 'remarcar'
}
