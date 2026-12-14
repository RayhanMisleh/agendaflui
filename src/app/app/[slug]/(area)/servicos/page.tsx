import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { readStoreVisit } from '@/server/auth/guards'
import { todayIn } from '@/server/time'
import { ClientePagina } from '@/ui/shells'
import { carregarLoja, metadataDaLoja } from '../../_lib/loja'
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
 * pré-seleção (`?pet=&servicos=&profissional=`) é a mesma do Início (`prepararCascata`). Pet shop sem pet leva ao quiz e volta
 * para cá. Quem não é cliente (visitante, pessoa sem vínculo) vai para os serviços da página pública da loja, que é o destino do
 * link de banner que o painel sugere (o endereço sai do cadastro, nunca do texto da URL).
 */
export default async function ServicosPage({ params, searchParams }: Props) {
  const { slug } = await params
  const visit = await readStoreVisit(slug)
  if (visit.kind !== 'customer') {
    const loja = await carregarLoja(slug)
    if (!loja) notFound()
    redirect(`/${loja.ref.slug}#servicos`)
  }
  const cascata = await prepararCascata(visit, await searchParams)
  if (cascata.semPets) return redirect(`/${slug}/boas-vindas?volta=${encodeURIComponent(`/${slug}/servicos`)}`)
  const agenda = await agendaDoCliente(visit.person.userId)
  return (
    <ClientePagina width="column" title="Serviços">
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
