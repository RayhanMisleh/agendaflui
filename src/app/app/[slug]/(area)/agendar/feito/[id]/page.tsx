import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { um } from '@/app/_lib/params'
import { requireCustomer } from '@/server/auth/guards'
import { DomainError } from '@/server/domain/errors'
import { getAppointment } from '@/server/domain/scheduling/appointments'
import { formatLongDate } from '@/ui/format'
import { ClientePagina } from '@/ui/shells'
import { metadataDaLoja } from '../../../../_lib/loja'
import { agendaDoCliente } from '../../../horarios/_lib/agenda'
import { GoogleAgenda } from '../../../horarios/_lib/GoogleAgenda'
import { Sucesso } from './Sucesso'

type Props = { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metadataDaLoja((await params).slug, 'Horário marcado')
}

/**
 * Depois de marcar ou remarcar. O agendamento de outro cliente (ou de outra loja) não existe aqui: 404. Horário que já não
 * está aberto (cancelado, concluído, falta: o voltar do navegador, um recarregar, uma repetição) não é comemorado: vai ao
 * detalhe, que mostra a situação de agora. A volta da Google Agenda mantém o `remarcado=1`.
 */
export default async function FeitoPage({ params, searchParams }: Props) {
  const { slug, id } = await params
  const visit = await requireCustomer(slug, `/${slug}/agendar/feito/${id}`)
  const [a, agenda, sp] = await Promise.all([
    getAppointment(visit.ctx, id).catch((err: unknown) => {
      if (err instanceof DomainError && (err.code === 'not_found' || err.code === 'forbidden')) return notFound()
      throw err
    }),
    agendaDoCliente(visit.person.userId),
    searchParams,
  ])
  if (a.status !== 'PENDING' && a.status !== 'CONFIRMED') redirect(`/${slug}/horarios/${a.id}`)
  const remarcado = um(sp.remarcado) === '1'
  return (
    <ClientePagina title="Horário marcado" hideTitle>
      <Sucesso
        slug={slug}
        d={{
          id: a.id,
          status: a.status,
          remarcado,
          dia: formatLongDate(a.local.date),
          hora: a.local.start,
          pet: a.pet?.name ?? null,
          servicos: a.items.map((i) => i.name),
          profissional: a.professional.name,
          totalCents: a.totalCents,
        }}
        agenda={<GoogleAgenda agenda={agenda} slug={slug} volta={`/${slug}/agendar/feito/${a.id}${remarcado ? '?remarcado=1' : ''}`} codigo={um(sp.google)} />}
      />
    </ClientePagina>
  )
}
