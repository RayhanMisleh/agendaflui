import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { um } from '@/app/_lib/params'
import { GoogleAviso } from '@/app/app/google/GoogleAviso'
import { readStoreVisit } from '@/server/auth/guards'
import { todayIn } from '@/server/time'
import { ClientePagina } from '@/ui/shells'
import { metadataDaLoja } from '../../_lib/loja'
import { prepararCascata } from '../agendar/preparar'
import { agendaDoCliente } from '../horarios/_lib/agenda'
import { GoogleAgenda } from '../horarios/_lib/GoogleAgenda'
import { AgendarPassos } from './AgendarPassos'

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metadataDaLoja((await params).slug, 'Serviços')
}

/**
 * `/<slug>/servicos`: a tela Serviços do cliente, o Agendar em passos (pet, serviços, profissional, horário, confirmar). A
 * pré-seleção (`?pet=&servicos=&profissional=`) vem dos atalhos do Início (`prepararCascata`). Pet shop sem pet leva ao quiz e volta
 * para cá. Quem não é cliente vai para a página pública da loja (ver o layout).
 */
export default async function ServicosPage({ params, searchParams }: Props) {
  const { slug } = await params
  const visit = await readStoreVisit(slug)
  if (visit.kind !== 'customer') notFound() // o layout já redireciona; aqui só estreita o tipo
  const sp = await searchParams
  const cascata = await prepararCascata(visit, sp)
  if (cascata.semPets) return redirect(`/${slug}/boas-vindas?volta=${encodeURIComponent(`/${slug}/servicos`)}`)
  const agenda = await agendaDoCliente(visit.person.userId)
  return (
    <ClientePagina width="column" title="Serviços">
      {um(sp.google) !== '' ? <GoogleAviso codigo={um(sp.google)} /> : null}
      <AgendarPassos
        // A pré-seleção do endereço muda: recomeça os passos com ela.
        key={JSON.stringify(cascata.inicial)}
        slug={slug}
        today={todayIn(visit.ctx.timeZone, visit.ctx.clock())}
        pets={cascata.pets}
        modo="novo"
        inicial={cascata.inicial}
        agenda={<GoogleAgenda agenda={agenda} slug={slug} volta={`/${slug}/servicos`} />}
      />
    </ClientePagina>
  )
}
