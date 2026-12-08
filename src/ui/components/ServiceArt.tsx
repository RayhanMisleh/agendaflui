import { ServiceIcon } from '../service-icon'
import { Bubbles } from './Bubbles'
import { cx } from './cx'

/**
 * A "capa" de um serviço (não há foto de serviço): o ícone dele grande, na cor da loja, sobre a água da marca com as bolhas
 * de espuma. Decorativa (o nome do serviço sempre vem ao lado). `size`: `lg` no cartão do Início, `sm` no passo de serviços.
 */
export function ServiceArt({ icon, size = 'lg', className }: { icon: string; size?: 'sm' | 'lg'; className?: string }) {
  return (
    <span aria-hidden="true" className={cx('af-cl-svcart', `af-cl-svcart--${size}`, className)}>
      {size === 'lg' ? <Bubbles on="brand" count={3} /> : null}
      <span className="af-cl-svcart__icon">
        <ServiceIcon name={icon} size={size === 'lg' ? 40 : 24} />
      </span>
    </span>
  )
}
