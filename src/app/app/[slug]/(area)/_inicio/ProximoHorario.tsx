import Link from 'next/link'
import type { AppointmentView } from '@/server/domain/scheduling/appointments'
import { relativeDayLabel } from '@/ui/format'
import { Secao } from './Secao'

/**
 * O próximo horário do cliente, compacto: o dia (relativo) e a hora em destaque, o pet, os serviços, o profissional e o selo
 * de pendente. O cartão inteiro leva ao detalhe (é lá que se remarca ou cancela); "Ver todos" leva a Meus horários.
 */
export function ProximoHorario({ slug, next, today }: { slug: string; next: AppointmentView; today: string }) {
  const servicos = next.items.map((i) => i.name).join(', ')
  return (
    <Secao id="proximo" title="Seu próximo horário" more={{ href: `/${slug}/horarios`, label: 'Ver todos' }}>
      <article className="af-cl-next">
        <p className="af-cl-next__when">
          <span className="af-cl-next__day">{relativeDayLabel(next.local.date, today)}</span>
          <span className="af-cl-next__time af-tabular">{next.local.start}</span>
        </p>
        <div className="af-cl-next__body">
          <h3 className="af-cl-next__who">{next.pet?.name ?? servicos}</h3>
          <p className="af-cl-next__what">
            {next.pet ? `${servicos} · ` : ''}com {next.professional.name}
          </p>
          {next.status === 'PENDING' ? <p className="af-cl-next__pending">Aguardando a loja confirmar</p> : null}
          <Link href={`/${slug}/horarios/${next.id}`} className="af-cl-next__link">
            Ver detalhes
          </Link>
        </div>
      </article>
    </Secao>
  )
}
