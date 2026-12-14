import type { ReactNode } from 'react'
import { cx } from '../components/cx'
import { PageTransition } from './PageTransition'

/** Largura do miolo, sempre no meio da área ao lado da barra: até 1200 px (listas e números), sem teto (`full`, a agenda), média (ajustes) ou coluna (formulário). */
export type ShellPageWidth = 'full' | 'medium' | 'column'

/**
 * A página dentro da moldura: título, ações à direita e o corpo. É a única parte que troca ao navegar, e a que leva a
 * transição (`PageTransition`); a barra, o menu e o topo ficam no layout e nunca animam.
 */
export function ShellPage({
  title,
  actions,
  headingLevel = 1,
  width,
  children,
}: {
  title: string
  actions?: ReactNode
  /** Na vitrine a moldura vem embutida em outra página, e o título é um `h2`. */
  headingLevel?: 1 | 2
  /** Sem ela, até 1200 px. O `loading.tsx` da tela usa a mesma. */
  width?: ShellPageWidth | undefined
  children: ReactNode
}) {
  const Heading = headingLevel === 2 ? 'h2' : 'h1'
  return (
    <PageTransition>
      <div className={cx('af-shell__inner', width && `af-shell__inner--${width}`)}>
        <div className="af-shell__head">
          <Heading className="af-shell__title">{title}</Heading>
          {actions ? <div className="af-shell__actions">{actions}</div> : null}
        </div>
        <div className="af-shell__body">{children}</div>
      </div>
    </PageTransition>
  )
}
