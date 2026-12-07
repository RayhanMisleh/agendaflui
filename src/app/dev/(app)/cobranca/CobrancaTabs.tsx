import { NavTabs } from '@/ui/components'

export type AbaCobranca = 'hoje' | 'mensalidades' | 'suspensao'

export const ABAS_COBRANCA: readonly AbaCobranca[] = ['hoje', 'mensalidades', 'suspensao']

/** As três abas da página, cada uma com a sua rota (`?aba=`); "Para cobrar hoje" é a padrão. Os números são as linhas de cada fila. */
export function CobrancaTabs({ aba, hoje, suspensao }: { aba: AbaCobranca; hoje: number; suspensao: number }) {
  return (
    <NavTabs
      label="Cobrança"
      items={[
        { id: 'hoje', label: `Para cobrar hoje (${hoje})`, href: '/cobranca', active: aba === 'hoje' },
        { id: 'mensalidades', label: 'Mensalidades', href: '/cobranca?aba=mensalidades', active: aba === 'mensalidades' },
        { id: 'suspensao', label: `Avaliar suspensão (${suspensao})`, href: '/cobranca?aba=suspensao', active: aba === 'suspensao' },
      ]}
    />
  )
}
