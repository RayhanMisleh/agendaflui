import { NavTabs } from '@/ui/components'

/** As abas de Auditoria: cada uma é uma rota. */
export function AuditoriaTabs() {
  return (
    <NavTabs
      label="Abas da auditoria"
      items={[
        { id: 'registros', label: 'Registros', href: '/auditoria', exact: true },
        { id: 'sistema', label: 'Sistema', href: '/auditoria/sistema', exact: true },
      ]}
    />
  )
}
