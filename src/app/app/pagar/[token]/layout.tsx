import type { ReactNode } from 'react'
import { BrandMark } from '@/ui/shells'
import { ThemeScope } from '@/ui/theme/ThemeScope'
import { TEMA_ENTRADA } from '../../_lib/marca'

/**
 * Moldura própria da página pública de pagamento: sem sessão, sem menu. Só a marca Agenda Flui no topo e o miolo de uma coluna,
 * pensado para o celular.
 */
export default function PagarLayout({ children }: { children: ReactNode }) {
  return (
    <ThemeScope theme={TEMA_ENTRADA} className="af-pagar">
      <header className="af-pagar__top">
        <BrandMark name="Agenda Flui" logoUrl={null} size="md" platform />
      </header>
      <main className="af-pagar__main">{children}</main>
    </ThemeScope>
  )
}
