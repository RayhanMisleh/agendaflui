import type { Metadata } from 'next'
import { readStoreVisit } from '@/server/auth/guards'
import { getStorefront } from '@/server/domain/storefront/storefront'
import { um } from '@/app/_lib/params'
import { safeReturnPath } from '@/shared/return-path'
import { getCustomerHome } from '@/server/domain/scheduling/customer-home'
import { GoogleAviso } from '@/app/app/google/GoogleAviso'
import { todayIn } from '@/server/time'
import { ClienteForaDaMoldura, ClientePagina } from '@/ui/shells'
import { LojaIndisponivel } from '../../_lib/LojaIndisponivel'
import { LojaPublica } from '../../_lib/LojaPublica'
import { carregarLoja, metadataDaLoja } from '../../_lib/loja'
import { prepararCascata } from '../agendar/preparar'
import { agendaDoCliente } from '../horarios/_lib/agenda'
import { GoogleAgenda } from '../horarios/_lib/GoogleAgenda'
import { Inicio } from '../_inicio/Inicio'

/** A página da loja indisponível, também nunca dentro da moldura do cliente. */
function Indisponivel() {
  return (
    <ClienteForaDaMoldura>
      <LojaIndisponivel />
    </ClienteForaDaMoldura>
  )
}

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metadataDaLoja((await params).slug)
}

/**
 * `/<slug>`: a página pública da loja para quem não é cliente (visitante, pessoa entrada sem vínculo, conta desativada) e o
 * Início para o cliente (a vitrine já lida aqui dá os cartões de serviço). Abrir a página nunca cria vínculo: só "Usar minha
 * conta" cria.
 */
export default async function LojaPage({ params, searchParams }: Props) {
  const { slug } = await params
  const visit = await readStoreVisit(slug)
  if (visit.kind === 'unavailable') return <Indisponivel />
  if (visit.kind === 'customer') {
    const sp = await searchParams
    const [home, storefront, cascata, agenda] = await Promise.all([getCustomerHome(visit.ctx), getStorefront(visit.ctx), prepararCascata(visit, sp), agendaDoCliente(visit.person.userId)])
    const google = um(sp.google)
    return (
      <ClientePagina title="Início" hideTitle>
        {google !== '' ? <GoogleAviso codigo={google} /> : null}
        <Inicio
          slug={slug}
          home={home}
          storefront={storefront}
          today={todayIn(visit.ctx.timeZone, visit.ctx.clock())}
          cascata={cascata}
          pedido={um(sp.r)}
          agenda={<GoogleAgenda agenda={agenda} slug={slug} volta={`/${slug}`} />}
        />
      </ClientePagina>
    )
  }
  const [loja, storefront] = await Promise.all([carregarLoja(slug), getStorefront(visit.ctx)])
  if (!loja) return <Indisponivel />
  const volta = safeReturnPath(slug, um((await searchParams).volta))
  // A página pública nunca fica dentro da moldura do cliente (quem perdeu o vínculo no meio do uso cai aqui com ela montada).
  return (
    <ClienteForaDaMoldura>
      <LojaPublica
        slug={slug}
        brand={loja.brand}
        storefront={storefront}
        volta={volta}
        visit={visit.kind === 'anonymous' ? { kind: 'anonymous' } : { kind: 'visitor', person: visit.person, isStaff: visit.isStaff, blocked: visit.blocked }}
      />
    </ClienteForaDaMoldura>
  )
}
