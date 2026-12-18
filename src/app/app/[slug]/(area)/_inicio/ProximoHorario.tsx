import Link from 'next/link'
import { CalendarClock } from 'lucide-react'
import type { AppointmentView } from '@/server/domain/scheduling/appointments'
import { AppointmentStatusBadge, LinkButton } from '@/ui/components'
import { formatMoney, relativeDayLabel } from '@/ui/format'

/**
 * O próximo horário do cliente, completo: o dia (relativo) e a hora em destaque, o pet, os serviços, o profissional, o total e a
 * situação, com "Ver detalhes" e (dentro do prazo) "Remarcar". Com mais de um horário futuro, "Ver todos" leva a Meus horários.
 */
export function ProximoHorario({ slug, next, today, total }: { slug: string; next: AppointmentView; today: string; total: number }) {
  const servicos = next.items.map((i) => i.name).join(', ')
  return (
    <article className="af-cl-next" aria-labelledby="proximo-titulo">
      <div className="af-cl-next__head">
        <h3 id="proximo-titulo" className="af-cl-next__label">
          Seu próximo horário
        </h3>
        {total > 1 ? (
          <Link href={`/${slug}/horarios`} className="af-cl-next__all">
            Ver todos ({total})
          </Link>
        ) : null}
      </div>
      <div className="af-cl-next__main">
        <p className="af-cl-next__when">
          <span className="af-cl-next__day">{relativeDayLabel(next.local.date, today)}</span>
          <span className="af-cl-next__time af-tabular">{next.local.start}</span>
        </p>
        <div className="af-cl-next__body">
          <h4 className="af-cl-next__who">{next.pet?.name ?? servicos}</h4>
          <p className="af-cl-next__what">{next.pet ? `${servicos} · ` : ''}com {next.professional.name}{next.unit ? ` · ${next.unit.name}` : ''}</p>
          <p className="af-cl-next__total af-tabular">{formatMoney(next.totalCents)}</p>
          <AppointmentStatusBadge status={next.status} />
        </div>
      </div>
      <div className="af-cl-next__actions">
        <LinkButton href={`/${slug}/horarios/${next.id}`} variant="secondary">
          Ver detalhes
        </LinkButton>
        {next.change.allowed ? (
          <LinkButton href={`/${slug}/horarios/${next.id}/remarcar`} variant="ghost" icon={<CalendarClock size={18} />}>
            Remarcar
          </LinkButton>
        ) : null}
      </div>
    </article>
  )
}
