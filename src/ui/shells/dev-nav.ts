import { Building2, LayoutDashboard, Receipt, ScrollText, Settings, ShieldCheck } from 'lucide-react'
import type { NavItem } from './nav'

export { isNavActive } from './nav'

/**
 * Os seis destinos do painel dev. O item ativo sai da rota (ver `isNavActive`), não de um campo fixo.
 */
export const DEV_NAV: NavItem[] = [
  { href: '/', label: 'Visão geral', shortLabel: 'Geral', icon: LayoutDashboard },
  { href: '/contas', label: 'Contas', icon: Building2 },
  { href: '/cobranca', label: 'Cobrança', icon: Receipt },
  { href: '/admins', label: 'Admins', icon: ShieldCheck },
  { href: '/auditoria', label: 'Auditoria', icon: ScrollText },
  { href: '/configuracoes', label: 'Configurações', shortLabel: 'Config.', icon: Settings },
]
