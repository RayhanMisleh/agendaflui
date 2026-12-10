import { ServiceIcon } from '../service-icon'
import { Bubbles } from './Bubbles'

/**
 * A "capa" de um serviço sem foto: o ícone dele grande, na cor da loja, sobre a água da marca com as bolhas de espuma. Decorativa
 * (o nome do serviço sempre vem ao lado). Preenche o quadro do pai.
 */
export function ServiceArt({ icon }: { icon: string }) {
  return (
    <span aria-hidden="true" className="af-cl-svcart">
      <Bubbles on="brand" count={3} />
      <span className="af-cl-svcart__icon">
        <ServiceIcon name={icon} size={40} />
      </span>
    </span>
  )
}
