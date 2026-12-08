import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

/**
 * Um bloco do Início: título e, à direita, o atalho para a tela inteira ("Ver tudo", "Ver todos"). Não é marco de região (a
 * página teria marcos demais, e o carrossel de dentro já é uma região com o mesmo nome): o título `h2` organiza a leitura.
 */
export function Secao({ id, title, more, className, children }: { id: string; title: string; more?: { href: string; label: string }; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={className ? `af-cl-block ${className}` : 'af-cl-block'}>
      <div className="af-cl-block__head">
        <h2 id={`${id}-titulo`} className="af-cl-block__title">
          {title}
        </h2>
        {more ? (
          <Link href={more.href} className="af-cl-block__more" aria-label={`${more.label}: ${title}`}>
            {more.label}
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  )
}
