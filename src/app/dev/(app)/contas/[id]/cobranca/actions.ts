'use server'
import { revalidatePath } from 'next/cache'
import type { BillingMethod, BillingReminderStep } from '@/server/db/generated/client'
import { DomainError } from '@/server/domain/errors'
import { cancelPayment, receivePaymentInCash, refundPayment, restorePayment, undoPaymentInCash, updatePaymentDueOrValue } from '@/server/domain/platform/billing/payment-actions'
import { businessBilling } from '@/server/domain/platform/billing/queries'
import type { BusinessBilling, BusinessBillingPayment } from '@/server/domain/platform/billing/queries'
import { markReminder } from '@/server/domain/platform/billing/reminder-actions'
import { activateSubscription, cancelSubscription, changeSubscriptionValue, setRemindersPaused } from '@/server/domain/platform/billing/subscriptions'
import { erroDeCampo, feito, ler, renomear } from '@/app/_lib/campos'
import type { FormState } from '@/app/_lib/form-state'
import { parseMoney } from '@/ui/money'
import { adminAction } from '../../../_lib/action'
import type { PlatformAdminActor } from '../../../_lib/action'
import { MSG_CONFLITO } from '../forms'
import type { Campos } from '../forms'

/*
 * Ações da aba Cobrança da loja. O primeiro argumento de toda ação é o id da conta, ligado pela página (`acao.bind(null, id)`);
 * ele não é prova de nada, então o mês e a mensalidade que o formulário escolhe são conferidos contra ESTA conta antes de
 * qualquer chamada: um formulário nunca mexe em mês de outra conta. As regras de cada ação (versão, estado, Asaas) são do domínio.
 */

function atualizar(): void {
  revalidatePath('/dev/contas/[id]', 'layout')
}

function feitoNaConta(mensagem: string, v: Campos): FormState<Campos> {
  atualizar()
  return feito(mensagem, v)
}

type Entrada = { nomes: readonly string[]; caixas?: readonly string[]; mapa?: Record<string, string> }

/** Monta uma ação da aba: `(businessId, estado anterior, formulário)`. O id ligado vale sempre; o formulário não o escolhe. */
function porCobranca<R>(entrada: Entrada, run: (admin: PlatformAdminActor, v: Campos) => Promise<R>, done: (r: R, v: Campos) => FormState<Campos>) {
  return async (businessId: string, prev: FormState<Campos>, fd: FormData): Promise<FormState<Campos>> =>
    adminAction(
      (f) => ({ ...ler(f, entrada.nomes, entrada.caixas), businessId }),
      async (admin, v) => {
        try {
          return await run(admin, v)
        } catch (err) {
          const comMapa = entrada.mapa ? renomear(err, entrada.mapa) : err
          if (comMapa instanceof DomainError && comMapa.reason === 'stale_version') {
            throw new DomainError('conflict', MSG_CONFLITO, { reason: 'stale_version' })
          }
          throw comMapa
        }
      },
      done,
    )(prev, fd)
}

const agora = (): Date => new Date()
const versao = (v: Campos): number => Number(v.version)

/** O mês do formulário, se ele é desta conta. */
async function mesDaConta(admin: PlatformAdminActor, v: Campos): Promise<BusinessBillingPayment> {
  const dados = await businessBilling(admin, v.businessId ?? '', agora())
  const mes = dados.payments.find((p) => p.paymentId === v.paymentId)
  if (!mes) throw new DomainError('not_found', 'Mensalidade não encontrada nesta conta. Recarregue a página.')
  return mes
}

/** A mensalidade atual da conta (a que a tela mostra); o id nunca vem do formulário. */
async function assinaturaDaConta(admin: PlatformAdminActor, v: Campos): Promise<NonNullable<BusinessBilling['subscription']>> {
  const { subscription } = await businessBilling(admin, v.businessId ?? '', agora())
  if (subscription === null) throw new DomainError('not_found', 'Esta conta não tem mensalidade. Recarregue a página.')
  return subscription
}

function valorEmCentavos(v: Campos, campo = 'value'): number {
  const cents = parseMoney(v[campo] ?? '')
  if (cents === null) throw erroDeCampo(campo, 'Digite um valor em reais, por exemplo 149,90.')
  return cents
}

const METODOS: readonly BillingMethod[] = ['PIX', 'BOLETO', 'PIX_BOLETO']
const ETAPAS: readonly BillingReminderStep[] = ['BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3', 'PAID']
const CAMPOS_DO_DOMINIO = { valueCents: 'value', firstDueDate: 'dueDate' }

// ---------------------------------------------------------------- mensalidade

export const ativarMensalidade = porCobranca(
  { nomes: ['version', 'value', 'dueDate', 'method', 'document'], mapa: CAMPOS_DO_DOMINIO },
  (admin, v) => {
    const metodo = METODOS.find((m) => m === v.method)
    if (metodo === undefined) throw erroDeCampo('method', 'Escolha a forma de pagamento.')
    const documento = (v.document ?? '').trim()
    return activateSubscription(
      admin,
      v.businessId ?? '',
      { valueCents: valorEmCentavos(v), firstDueDate: v.dueDate ?? '', method: metodo, document: documento === '' ? null : documento, businessVersion: versao(v) },
      agora(),
    )
  },
  (r, v) => feitoNaConta(r.dueDateNotice === null ? 'Mensalidade ativada.' : `Mensalidade ativada. ${r.dueDateNotice}`, v),
)

export const alterarValor = porCobranca(
  { nomes: ['version', 'value'], caixas: ['applyToOpen'], mapa: CAMPOS_DO_DOMINIO },
  async (admin, v) => {
    const assinatura = await assinaturaDaConta(admin, v)
    return changeSubscriptionValue(admin, assinatura.id, { valueCents: valorEmCentavos(v), applyToOpen: v.applyToOpen === 'on', version: versao(v) }, agora())
  },
  (r, v) => feitoNaConta('Valor da mensalidade alterado.', v),
)

export const cancelarMensalidade = porCobranca(
  { nomes: ['version'] },
  async (admin, v) => {
    const assinatura = await assinaturaDaConta(admin, v)
    return cancelSubscription(admin, assinatura.id, { version: versao(v) }, agora())
  },
  (r, v) =>
    feitoNaConta(
      r.status === 'CANCELED' ? 'Mensalidade cancelada.' : 'Cancelamento pedido, mas o Asaas não confirmou tudo. A rotina diária tenta de novo.',
      v,
    ),
)

export const pausarAvisos = porCobranca(
  { nomes: ['version', 'paused'] },
  async (admin, v) => {
    const assinatura = await assinaturaDaConta(admin, v)
    await setRemindersPaused(admin, assinatura.id, { paused: v.paused === 'true', version: versao(v) }, agora())
    return v.paused === 'true'
  },
  (pausado, v) => feitoNaConta(pausado ? 'Avisos pausados.' : 'Avisos retomados.', v),
)

// ---------------------------------------------------------------- meses

/** Só manda o que mudou: um vencimento vencido que não mudou não pode ir de novo (o domínio recusa data passada). */
export const alterarMes = porCobranca(
  { nomes: ['paymentId', 'version', 'dueDate', 'value'], mapa: CAMPOS_DO_DOMINIO },
  async (admin, v) => {
    const mes = await mesDaConta(admin, v)
    const cents = valorEmCentavos(v)
    const dueDate = (v.dueDate ?? '').trim()
    return updatePaymentDueOrValue(
      admin,
      mes.paymentId,
      { ...(dueDate !== '' && dueDate !== mes.dueDate ? { dueDate } : {}), ...(cents !== mes.valueCents ? { valueCents: cents } : {}), version: versao(v) },
      agora(),
    )
  },
  (r, v) => feitoNaConta(r.notice === null ? 'Mês alterado.' : `Mês alterado. ${r.notice}`, v),
)

export const receberEmDinheiro = porCobranca(
  { nomes: ['paymentId', 'version', 'paymentDate', 'value'], mapa: CAMPOS_DO_DOMINIO },
  async (admin, v) => {
    const mes = await mesDaConta(admin, v)
    return receivePaymentInCash(admin, mes.paymentId, { paymentDate: v.paymentDate ?? '', valueCents: valorEmCentavos(v), version: versao(v) }, agora())
  },
  (r, v) => feitoNaConta('Recebimento em dinheiro registrado.', v),
)

type AcaoDoMes = (admin: PlatformAdminActor, paymentId: string, input: { version: number }, now: Date) => Promise<void>

function doMes(acao: AcaoDoMes, mensagem: string) {
  return porCobranca(
    { nomes: ['paymentId', 'version'] },
    async (admin, v) => {
      const mes = await mesDaConta(admin, v)
      await acao(admin, mes.paymentId, { version: versao(v) }, agora())
    },
    (r, v) => feitoNaConta(mensagem, v),
  )
}

export const desfazerDinheiro = doMes(undoPaymentInCash, 'Recebimento em dinheiro desfeito.')
export const estornarMes = doMes(refundPayment, 'Estorno pedido. O Asaas confirma em instantes.')
export const cancelarMes = doMes(cancelPayment, 'Mês cancelado.')
export const restaurarMes = doMes(restorePayment, 'Mês restaurado.')

/** "Marcar como enviado": a mensagem foi copiada ou mandada pelo WhatsApp e o admin confirma que seguiu. */
export const marcarAviso = porCobranca(
  { nomes: ['paymentId', 'step'] },
  async (admin, v) => {
    const mes = await mesDaConta(admin, v)
    const etapa = ETAPAS.find((e) => e === v.step)
    if (etapa === undefined) throw erroDeCampo('step', 'Escolha a etapa do aviso.')
    await markReminder(admin, mes.paymentId, { step: etapa, status: 'SENT' }, agora())
  },
  (r, v) => feitoNaConta('Aviso marcado como enviado.', v),
)
