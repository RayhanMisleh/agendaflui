import { NavTabs } from '@/ui/components'

export type AbaCobranca = 'mensalidades' | 'planos'

export const ABAS_COBRANCA: readonly AbaCobranca[] = ['mensalidades', 'planos']

/** As duas abas da página, cada uma com a sua rota (`?aba=`); "Mensalidades" é a padrão. */
export function CobrancaTabs({ aba }: { aba: AbaCobranca }) {
  return (
    <NavTabs
      label="Cobrança"
      items={[
        { id: 'mensalidades', label: 'Mensalidades', href: '/cobranca', active: aba === 'mensalidades' },
        { id: 'planos', label: 'Planos', href: '/cobranca?aba=planos', active: aba === 'planos' },
      ]}
    />
  )
}
