import type { Metadata } from 'next'
import { requirePlatformAdmin } from '@/server/auth/guards'
import { getBillingSettings } from '@/server/domain/platform/billing/settings'
import { ShellPage } from '@/ui/shells'
import { SistemaTabs } from '../SistemaTabs'
import { AsaasForms } from './AsaasForms'
import { conectarAsaas, desconectarAsaas, limparSandbox, reativarWebhook, salvarPadroes, salvarRegua, testarConexao, trocarChave } from './actions'

export const metadata: Metadata = { title: 'Asaas | Agenda Flui' }

export default async function AsaasPage() {
  const admin = await requirePlatformAdmin()
  const dados = await getBillingSettings(admin)
  return (
    <ShellPage title="Asaas">
      <SistemaTabs />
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
          regua: salvarRegua,
        }}
      />
    </ShellPage>
  )
}
