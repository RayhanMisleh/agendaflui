import type { Metadata } from 'next'
import { can } from '@/server/auth/capabilities'
import { requireTenant } from '@/server/auth/guards'
import { getAgendaPage } from '@/server/domain/scheduling/agenda-page'
import { um } from '@/app/_lib/params'
import { ShellPage } from '@/ui/shells'
import { AgendaPainel } from './AgendaPainel'
import { TERMS } from '@/shared/terms'

export const metadata: Metadata = { title: 'Agenda | Agenda Flui' }

export default async function AgendaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireTenant('view_own_agenda')
  const q = await searchParams
  const acao = um(q.acao)
  const page = await getAgendaPage(ctx, {
    visao: um(q.visao),
    data: um(q.data),
    profissionais: um(q.profissionais),
    profissional: um(q.profissional),
    unidade: um(q.unidade),
    cancelados: um(q.cancelados),
    lista: um(q.lista),
    ...(acao === 'marcar' ? { cliente: um(q.cliente) } : {}),
  })
  return (
    <ShellPage title="Agenda" width="full">
      <AgendaPainel
        page={page}
        termos={{ customerSingular: TERMS.customerSingular, professionalSingular: TERMS.professionalSingular, professionalPlural: TERMS.professionalPlural }}
        agendamento={um(q.ag) || null}
        abrir={acao === 'marcar' || acao === 'bloquear' ? acao : null}
        podeBloquear={can(ctx.actor, 'manage_own_availability')}
        podeCadastrar={can(ctx.actor, 'manage_clients')}
        podeEquipe={can(ctx.actor, 'manage_team')}
      />
    </ShellPage>
  )
}
