import type { Metadata } from 'next'
import { requirePlatformAdmin } from '@/server/auth/guards'
import { getBillingSettings } from '@/server/domain/platform/billing/settings'
import { LinkButton } from '@/ui/components'
import { ShellPage } from '@/ui/shells'
import { ConfiguracoesTabs } from '../ConfiguracoesTabs'
import { AsaasForms } from './AsaasForms'
import { conectarAsaas, desconectarAsaas, limparSandbox, reativarWebhook, salvarPadroes, testarConexao, trocarChave } from './actions'

export const metadata: Metadata = { title: 'Asaas | Agenda Flui' }

export default async function AsaasPage() {
  const admin = await requirePlatformAdmin()
  const dados = await getBillingSettings(admin)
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
      <AsaasForms
        dados={dados}
        acoes={{
          testar: testarConexao,
          conectar: conectarAsaas,
          trocar: trocarChave,
          reativar: reativarWebhook,
          desconectar: desconectarAsaas,
          limpar: limparSandbox,
          padroes: salvarPadroes,
        }}
      />
    </ShellPage>
  )
}
