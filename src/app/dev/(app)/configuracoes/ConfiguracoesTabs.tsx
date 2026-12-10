import { NavTabs } from '@/ui/components'

/** As abas de Configurações. Hoje só Integrações; Google e Asaas são formulários dentro dela. */
export function ConfiguracoesTabs() {
  return <NavTabs label="Abas das configurações" items={[{ id: 'integracoes', label: 'Integrações', href: '/configuracoes' }]} />
}
