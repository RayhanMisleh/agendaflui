import type { Metadata } from 'next'
import { requirePerson } from '@/server/auth/guards'
import { getPersonAccount } from '@/server/auth/person-account'
import { FotoDaPessoa } from '@/app/_lib/FotoDaPessoa'
import { um } from '@/app/_lib/params'
import { Button, Card } from '@/ui/components'
import { AccountPage } from '@/ui/shells'
import { LogOut } from 'lucide-react'
import { GoogleAviso } from '../google/GoogleAviso'
import { sair } from './actions'
import { AgendaGoogleSecao } from './_partes/AgendaGoogleSecao'
import { AvisosSecao } from './_partes/AvisosSecao'
import { DadosForm } from './_partes/DadosForm'
import { EmailForm } from './_partes/EmailForm'
import { ExcluirLojaSecao } from './_partes/ExcluirLojaSecao'
import { GoogleSecao } from './_partes/GoogleSecao'
import { LojasSecao } from './_partes/LojasSecao'
import { SenhaForm } from './_partes/SenhaForm'

export const metadata: Metadata = { title: 'Minha conta | Agenda Flui' }

/** Os resultados que pertencem ao cartão da agenda (o resto aparece no cartão do Google). */
const CODIGOS_DA_AGENDA = new Set(['agenda_ligada', 'agenda_desligada', 'calendar_wrong_google', 'calendar_staff_only', 'calendar_scope_missing'])
const agendaAviso = (codigo: string): boolean => CODIGOS_DA_AGENDA.has(codigo)

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

/** Minha conta: o que é da pessoa (foto, dados, e-mail, senha, Google), os avisos da equipe e a troca de loja do cliente e a exclusão da conta em cada loja. */
export default async function ContaPage({ searchParams }: Props) {
  const sessao = await requirePerson()
  const conta = await getPersonAccount(sessao.user.id, sessao.customerBusinessId)
  const q = await searchParams
  const codigo = um(q['google'])
  const lojaAtual = conta.stores.find((s) => s.current) ?? conta.stores[0] ?? null
  const voltar = conta.staff
    ? { href: '/painel', label: 'Voltar ao painel' }
    : lojaAtual
      ? { href: `/${lojaAtual.slug}`, label: 'Voltar à loja' }
      : null
  return (
    <AccountPage title="Minha conta" back={voltar}>
      <Card as="section" aria-label="Sua foto" className="af-conta__card">
        <FotoDaPessoa pessoa={conta} destino="/conta" codigo={um(q['foto'])} />
      </Card>
      <DadosForm name={conta.name} phoneLabel={conta.phoneLabel} shared={conta.stores.length > 0} />
      <EmailForm email={conta.email} google={conta.google ? { email: conta.google.email } : null} hasPassword={conta.hasPassword} />
      <SenhaForm hasPassword={conta.hasPassword} />
      {conta.googleAvailable || conta.google ? (
        <GoogleSecao
          google={conta.google ? { email: conta.google.email } : null}
          hasPassword={conta.hasPassword}
          email={conta.email}
          agendaLigada={conta.calendar?.state === 'on'}
          aviso={codigo && !agendaAviso(codigo) ? <GoogleAviso codigo={codigo} /> : null}
        />
      ) : null}
      {conta.calendar ? (
        <AgendaGoogleSecao
          state={conta.calendar.state}
          available={conta.calendar.available}
          syncedLabel={conta.calendar.syncedLabel}
          aviso={agendaAviso(codigo) ? <GoogleAviso codigo={codigo} /> : null}
        />
      ) : null}
      {conta.staff?.canWatchAll ? <AvisosSecao businessName={conta.staff.businessName} watchAll={conta.staff.watchAll} /> : null}
      {conta.stores.length >= 2 ? <LojasSecao stores={conta.stores} /> : null}
      {conta.stores.length >= 1 ? <ExcluirLojaSecao stores={conta.stores} /> : null}
      <div className="af-conta__foot">
        <form action={sair}>
          <Button type="submit" variant="ghost" icon={<LogOut size={18} />}>
            Sair
          </Button>
        </form>
      </div>
    </AccountPage>
  )
}
