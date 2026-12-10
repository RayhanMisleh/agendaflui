import type { Metadata } from 'next'
import { requireTenant } from '@/server/auth/guards'
import { getPainelContext } from '@/server/domain/settings/painel-context'
import { Card, LinkButton } from '@/ui/components'
import { ShellPage } from '@/ui/shells'
import { NovoProfissionalForm } from '../FichaForms'
import { TERMS } from '@/shared/terms'

export const metadata: Metadata = { title: 'Nova ficha | Agenda Flui' }

export default async function NovoProfissionalPage() {
  const ctx = await requireTenant('manage_team')
  await getPainelContext(ctx)
  const terms = TERMS
  return (
    <ShellPage
      width="column"
      title={`Adicionar ${terms.professionalSingular.toLowerCase()}`}
      actions={
        <LinkButton href="/painel/equipe" variant="ghost">
          Voltar para {terms.professionalPlural.toLowerCase()}
        </LinkButton>
      }
    >
      <Card as="section" aria-label="Cadastro" className="af-profile">
        <NovoProfissionalForm singular={terms.professionalSingular} />
      </Card>
    </ShellPage>
  )
}
