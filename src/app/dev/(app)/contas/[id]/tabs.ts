import type { NavTabItem } from '@/ui/components/NavTabs'

/** As abas da conta, em ordem. Cada uma é uma rota; "Integrações" guarda os segredos do Mercado Pago e da Frenet e "Cobrança" a mensalidade da loja. */
export const ACCOUNT_TABS: ReadonlyArray<{ id: string; label: string; path: string }> = [
  { id: 'resumo', label: 'Resumo', path: '' },
  { id: 'marca', label: 'Marca', path: '/marca' },
  { id: 'modulos', label: 'Módulos', path: '/modulos' },
  { id: 'regras', label: 'Regras', path: '/regras' },
  { id: 'unidades', label: 'Unidades', path: '/unidades' },
  { id: 'equipe', label: 'Equipe', path: '/equipe' },
  { id: 'integracoes', label: 'Integrações', path: '/integracoes' },
  { id: 'cobranca', label: 'Cobrança', path: '/cobranca' },
  { id: 'auditoria', label: 'Auditoria', path: '/auditoria' },
]

export function accountTabs(businessId: string): NavTabItem[] {
  return ACCOUNT_TABS.map((t) => ({ id: t.id, label: t.label, href: `/contas/${businessId}${t.path}`, exact: t.path === '' }))
}
