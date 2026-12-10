'use server'
import { revalidatePath } from 'next/cache'
import { DomainError } from '@/server/domain/errors'
import { cancelPayment, receivePaymentInCash, refundPayment, restorePayment, undoPaymentInCash, updatePaymentDueOrValue } from '@/server/domain/platform/billing/payment-actions'
import { businessBilling } from '@/server/domain/platform/billing/queries'
import type { BusinessBilling, BusinessBillingPayment } from '@/server/domain/platform/billing/queries'
import { attachPlan } from '@/server/domain/platform/billing/plans'
import { changeTrial, type TrialChange } from '@/server/domain/platform/billing/trial'
import { activateSubscription, cancelSubscription, changeSubscriptionValue } from '@/server/domain/platform/billing/subscriptions'
import { erroDeCampo, feito, ler, renomear } from '@/app/_lib/campos'
import type { FormState } from '@/app/_lib/form-state'
import { formatLocalDate } from '@/ui/format'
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

const CAMPOS_DO_DOMINIO = { valueCents: 'value', firstDueDate: 'dueDate' }

// ---------------------------------------------------------------- mensalidade

/** Anexa o plano escolhido à conta; vazio solta o plano ("Definir depois"). */
export const anexarPlano = porCobranca(
  { nomes: ['version', 'planId'] },
  (admin, v) => attachPlan(admin, v.businessId ?? '', (v.planId ?? '') === '' ? null : (v.planId ?? ''), versao(v)),
  (r, v) => feitoNaConta(v.planId === '' ? 'Plano removido da conta.' : 'Plano salvo.', v),
)

/** Dá, estende, muda, encerra (`end`) ou retira (`none`) o teste grátis; quem valida o período é o domínio. */
export const mudarTeste = porCobranca(
  { nomes: ['version', 'trial', 'trialDate'], mapa: { period: 'trial', lastFreeDay: 'trialDate' } },
  (admin, v) => changeTrial(admin, v.businessId ?? '', { period: v.trial as TrialChange['period'], lastFreeDay: v.trialDate ?? '' }, versao(v), agora()),
  (r, v) =>
    feitoNaConta(r.trialEndsOn === null ? 'Teste grátis retirado.' : v.trial === 'end' ? 'Teste grátis encerrado.' : `Teste grátis salvo. A cobrança começa em ${formatLocalDate(r.trialEndsOn)}.`, v),
)

/** Gera o link de cobrança: o plano dá ciclo, forma e fidelidade; o valor do formulário só vale se for combinado. */
export const ativarMensalidade = porCobranca(
  { nomes: ['version', 'planId', 'planVersion', 'value', 'dueDate', 'document'], mapa: CAMPOS_DO_DOMINIO },
  (admin, v) => {
    const documento = (v.document ?? '').trim()
    return activateSubscription(
      admin,
      v.businessId ?? '',
      { planId: v.planId ?? '', planVersion: Number(v.planVersion), valueCents: valorEmCentavos(v), firstDueDate: v.dueDate ?? '', document: documento === '' ? null : documento, businessVersion: versao(v) },
      agora(),
    )
  },
  (r, v) => feitoNaConta(r.dueDateNotice === null ? 'Link de cobrança gerado.' : `Link de cobrança gerado. ${r.dueDateNotice}`, v),
)

export const alterarValor = porCobranca(
  { nomes: ['version', 'value'], caixas: ['applyToOpen'], mapa: CAMPOS_DO_DOMINIO },
  async (admin, v) => {
    const assinatura = await assinaturaDaConta(admin, v)
    return changeSubscriptionValue(admin, assinatura.id, { valueCents: valorEmCentavos(v), applyToOpen: v.applyToOpen === 'on', version: versao(v) }, agora())
  },
  (r, v) => feitoNaConta('Valor da cobrança alterado.', v),
)

export const cancelarMensalidade = porCobranca(
  { nomes: ['version'] },
  async (admin, v) => {
    const assinatura = await assinaturaDaConta(admin, v)
    return cancelSubscription(admin, assinatura.id, { version: versao(v) }, agora())
  },
  (r, v) =>
    feitoNaConta(
      r.status === 'CANCELED' ? 'Cobrança cancelada.' : 'Cancelamento pedido, mas o Asaas não confirmou tudo. A rotina diária tenta de novo.',
      v,
    ),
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
