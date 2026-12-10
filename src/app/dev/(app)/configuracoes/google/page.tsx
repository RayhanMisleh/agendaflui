import type { Metadata } from 'next'
import { requirePlatformAdmin } from '@/server/auth/guards'
import { getGoogleSettings } from '@/server/domain/platform/google-settings'
import { formatDateTime } from '@/server/time'
import { LinkButton } from '@/ui/components'
import { ShellPage } from '@/ui/shells'
import { ConfiguracoesTabs } from '../ConfiguracoesTabs'
import { HorariosNota } from '../../_lib/HorariosNota'
import { GoogleForm } from './GoogleForm'
import { removerGoogle, salvarGoogle } from './actions'

export const metadata: Metadata = { title: 'Google | Agenda Flui' }

export default async function GooglePage() {
  const admin = await requirePlatformAdmin()
  const v = await getGoogleSettings(admin)
  return (
    <ShellPage
      width="medium"
      title="Configurações"
      actions={
        <LinkButton href="/configuracoes" variant="ghost">
          Voltar às integrações
        </LinkButton>
      }
    >
      <ConfiguracoesTabs />
      <HorariosNota />
      <GoogleForm
        dados={{
          configured: v.configured,
          clientId: v.clientId,
          secretLast4: v.secretLast4,
          savedLabel: v.updatedAt === null ? null : formatDateTime(v.updatedAt, 'America/Sao_Paulo'),
          redirectUrl: v.redirectUrl,
          version: v.version,
        }}
        acoes={{ salvar: salvarGoogle, remover: removerGoogle }}
      />
    </ShellPage>
  )
}
