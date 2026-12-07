import type { Metadata } from 'next'
import { businessBilling } from '@/server/domain/platform/billing/queries'
import { getBillingSettings } from '@/server/domain/platform/billing/settings'
import { addDays, todayIn } from '@/server/time'
import { EmptyState, LinkButton, ToastProvider } from '@/ui/components'
import { PLATFORM_TIME_ZONE } from '../../../_lib/format'
import { carregarConta } from '../_data'
import { AtivarMensalidade } from './AtivarMensalidade'
import type { ContextoMensagem } from './GerarMensagem'
import { MensalidadeAtiva } from './MensalidadeAtiva'
import { MesesTable } from './MesesTable'
import {
  alterarMes,
  alterarValor,
  ativarMensalidade,
  cancelarMensalidade,
  cancelarMes,
  desfazerDinheiro,
  estornarMes,
  marcarAviso,
  pausarAvisos,
  receberEmDinheiro,
  restaurarMes,
} from './actions'

export const metadata: Metadata = { title: 'Cobrança da conta | Agenda Flui' }

function primeiroNome(nome: string | undefined): string | null {
  const primeiro = nome?.trim().split(/\s+/)[0]
  return primeiro === undefined || primeiro === '' ? null : primeiro
}

/** O próximo dia `dia` (1 a 28) a partir de hoje, como `AAAA-MM-DD`; sem dia padrão, vazio. */
function vencimentoSugerido(dia: number | null, hoje: string): string {
  if (dia === null || dia < 1 || dia > 28) return ''
  const doMes = `${hoje.slice(0, 7)}-${String(dia).padStart(2, '0')}`
  if (doMes >= hoje) return doMes
  return `${addDays(`${hoje.slice(0, 7)}-01`, 32).slice(0, 7)}-${String(dia).padStart(2, '0')}`
}

export default async function CobrancaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { admin, conta } = await carregarConta(id)
  const agora = new Date()
  const [dados, config] = await Promise.all([businessBilling(admin, conta.id, agora), getBillingSettings(admin)])
  const hoje = todayIn(PLATFORM_TIME_ZONE, agora)
  const telefone = dados.owner?.phone?.trim() ? dados.owner.phone : conta.contactPhone
  const ctx: ContextoMensagem = {
    storeName: conta.name,
    greetingName: primeiroNome(dados.owner?.name) ?? conta.name,
    phone: telefone,
    link: dados.publicUrl,
    today: hoje,
    steps: config.reminderSteps.map((s) => ({ step: s.step, enabled: s.enabled, days: s.days, text: s.text })),
    // A multa e os juros da mensalidade da loja (os que o Asaas cobra); sem mensalidade, os padrões.
    fineBp: dados.subscription?.fineBp ?? config.fineBp,
    interestMonthBp: dados.subscription?.interestMonthBp ?? config.interestMonthBp,
  }
  const acoesMes = {
    alterar: alterarMes.bind(null, conta.id),
    receber: receberEmDinheiro.bind(null, conta.id),
    desfazer: desfazerDinheiro.bind(null, conta.id),
    estornar: estornarMes.bind(null, conta.id),
    cancelar: cancelarMes.bind(null, conta.id),
    restaurar: restaurarMes.bind(null, conta.id),
    marcar: marcarAviso.bind(null, conta.id),
  }
  const meses = dados.payments.length > 0 ? <MesesTable payments={dados.payments} acoes={acoesMes} ctx={ctx} /> : null
  return (
    <ToastProvider>
      <div className="af-keys__list">
        {dados.subscription === null ? (
          <>
            {!dados.settingsConnected ? (
              <EmptyState
                title="O Asaas não está conectado"
                description="Conecte o Asaas para ativar a mensalidade desta loja."
                action={<LinkButton href="/sistema/asaas">Abrir Sistema, Asaas</LinkButton>}
              />
            ) : conta.status !== 'ACTIVE' ? (
              <EmptyState title="Esta conta não tem mensalidade" description="Só uma conta ativa pode ter mensalidade. Reative a conta para ativar." />
            ) : (
              <AtivarMensalidade
                acao={ativarMensalidade.bind(null, conta.id)}
                dados={{ businessVersion: dados.businessVersion, document: dados.document, owner: dados.owner, defaults: dados.defaults, suggestedDueDate: vencimentoSugerido(dados.defaults.dueDay, hoje) }}
              />
            )}
          </>
        ) : (
          <MensalidadeAtiva
            dados={dados}
            ctx={ctx}
            acoes={{
              alterarValor: alterarValor.bind(null, conta.id),
              cancelar: cancelarMensalidade.bind(null, conta.id),
              pausar: pausarAvisos.bind(null, conta.id),
              marcar: acoesMes.marcar,
            }}
          />
        )}
        {meses}
      </div>
    </ToastProvider>
  )
}
