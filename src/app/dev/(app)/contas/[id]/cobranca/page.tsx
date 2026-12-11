import type { Metadata } from 'next'
import { businessBilling } from '@/server/domain/platform/billing/queries'
import { firstDueDateAfterTrial } from '@/server/domain/platform/billing/trial-dates'
import { listPlans } from '@/server/domain/platform/billing/plans'
import { addDays, todayIn } from '@/server/time'
import { EmptyState, LinkButton, ToastProvider } from '@/ui/components'
import { PLATFORM_TIME_ZONE } from '../../../_lib/format'
import { carregarConta } from '../_data'
import { GerarLink } from './GerarLink'
import { MensalidadeAtiva } from './MensalidadeAtiva'
import { MesesTable } from './MesesTable'
import { TesteGratis } from './TesteGratis'
import {
  alterarMes,
  alterarValor,
  anexarPlano,
  ativarMensalidade,
  cancelarMensalidade,
  cancelarMes,
  desfazerDinheiro,
  estornarMes,
  mudarTeste,
  receberEmDinheiro,
  restaurarMes,
} from './actions'

export const metadata: Metadata = { title: 'Cobrança da conta | Agenda Flui' }

/** Daqui a 7 dias como sugestão de primeiro vencimento; dia 29 a 31 passa para o dia 1 do mês seguinte (o dia vai de 1 a 28). */
function vencimentoSugerido(hoje: string): string {
  const candidato = addDays(hoje, 7)
  const dia = Number(candidato.slice(8, 10))
  return dia <= 28 ? candidato : `${addDays(candidato, 32 - dia).slice(0, 7)}-01`
}

export default async function CobrancaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { admin, conta } = await carregarConta(id)
  const agora = new Date()
  const [dados, planos] = await Promise.all([businessBilling(admin, conta.id, agora), listPlans(admin)])
  const hoje = todayIn(PLATFORM_TIME_ZONE, agora)
  const acoesMes = {
    alterar: alterarMes.bind(null, conta.id),
    receber: receberEmDinheiro.bind(null, conta.id),
    desfazer: desfazerDinheiro.bind(null, conta.id),
    estornar: estornarMes.bind(null, conta.id),
    cancelar: cancelarMes.bind(null, conta.id),
    restaurar: restaurarMes.bind(null, conta.id),
  }
  const emTeste = dados.trial?.state === 'active' ? dados.trial : null
  const meses = dados.payments.length > 0 ? <MesesTable payments={dados.payments} acoes={acoesMes} hoje={hoje} cobrancaEm={emTeste?.endsOn ?? null} /> : null
  const semCobranca = dados.subscription === null
  return (
    <ToastProvider>
      <>
        {conta.status !== 'ARCHIVED' && (semCobranca || emTeste !== null) ? (
          <TesteGratis
            acao={mudarTeste.bind(null, conta.id)}
            dados={{ businessVersion: dados.businessVersion, trial: dados.trial, comCobranca: !semCobranca, primeiroVencimento: dados.subscription?.nextDueDate ?? null, hoje }}
          />
        ) : null}
        {dados.subscription === null ? (
          <>
            {!dados.settingsConnected ? (
              <EmptyState
                title="O Asaas não está conectado"
                description="Conecte o Asaas para gerar o link de cobrança desta loja."
                action={<LinkButton href="/configuracoes/asaas">Abrir Configurações, Asaas</LinkButton>}
              />
            ) : conta.status !== 'ACTIVE' ? (
              <EmptyState title="Esta conta não tem cobrança" description="Só uma conta ativa pode ter cobrança. Reative a conta para gerar o link." />
            ) : (
              <GerarLink
                anexar={anexarPlano.bind(null, conta.id)}
                ativar={ativarMensalidade.bind(null, conta.id)}
                dados={{
                  businessVersion: dados.businessVersion,
                  document: dados.document,
                  owner: dados.owner,
                  plans: planos.filter((p) => p.active || p.id === dados.attachedPlanId),
                  attachedPlanId: dados.attachedPlanId,
                  suggestedDueDate: emTeste === null ? vencimentoSugerido(hoje) : firstDueDateAfterTrial(emTeste.endsOn),
                  trialEndsOn: emTeste?.endsOn ?? null,
                }}
              />
            )}
          </>
        ) : (
          <MensalidadeAtiva dados={dados} meses={meses} acoes={{ alterarValor: alterarValor.bind(null, conta.id), cancelar: cancelarMensalidade.bind(null, conta.id) }} />
        )}
        {dados.subscription === null ? meses : null}
      </>
    </ToastProvider>
  )
}
