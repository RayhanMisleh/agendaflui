'use server'
import { revalidatePath } from 'next/cache'
import type { BillingMethod } from '@/server/db/generated/client'
import {
  clearSandboxData,
  connectAsaas,
  disconnectAsaas,
  reactivateWebhook,
  replaceAsaasKey,
  saveBillingDefaults,
  saveReminderSteps,
  testAsaasConnection,
} from '@/server/domain/platform/billing/settings'
import type { BillingSettingsView } from '@/server/domain/platform/billing/settings'
import type { ReminderStepConfig } from '@/server/domain/platform/billing/reminders'
import { erroDeCampo, feito, ler, renomear } from '@/app/_lib/campos'
import type { Campos, EstadoCampos } from '@/app/_lib/campos'
import { parseMoney } from '@/ui/money'
import { adminAction } from '../../_lib/action'
import type { PlatformAdminActor } from '../../_lib/action'

/*
 * Ações da tela Sistema > Asaas. A chave de API digitada passa por aqui só até o domínio: ela NUNCA entra em `values` (o
 * estado do formulário que volta ao navegador), nem em erro, nem em log. O guarda de admin roda em toda execução, antes de
 * ler o formulário. Cada ação grava e revalida a página.
 */

const PAGINA = '/dev/sistema/asaas'
const AMBIENTES = ['SANDBOX', 'PRODUCTION'] as const
const METODOS: readonly BillingMethod[] = ['PIX', 'BOLETO', 'PIX_BOLETO']
/** As 6 etapas da régua, na ordem do domínio. */
const ETAPAS = ['BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3', 'PAID'] as const
const ETAPAS_COM_DIAS: readonly string[] = ['BEFORE', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3']

type Rodar<R> = (admin: PlatformAdminActor, v: Campos, chave: string) => Promise<R>

function porAsaas<R>(opts: { nomes?: readonly string[]; caixas?: readonly string[]; mapa?: Record<string, string>; run: Rodar<R>; done: (r: R, v: Campos) => EstadoCampos }) {
  return async (prev: EstadoCampos, fd: FormData): Promise<EstadoCampos> => {
    // Preenchido pelo `parse`, que `adminAction` só roda depois do guarda de admin: o formulário não é lido antes dele.
    let chave = ''
    return adminAction(
      (f): Campos => {
        const k = f.get('apiKey')
        chave = typeof k === 'string' ? k.trim() : ''
        return ler(f, ['version', ...(opts.nomes ?? [])], opts.caixas)
      },
      async (admin, v) => {
        try {
          return await opts.run(admin, v, chave)
        } catch (err) {
          throw opts.mapa ? renomear(err, opts.mapa) : err
        }
      },
      opts.done,
    )(prev, fd)
  }
}

const versao = (v: Campos): number => Number(v.version)
const ambiente = (v: Campos): 'SANDBOX' | 'PRODUCTION' => AMBIENTES.find((a) => a === v.environment) ?? 'SANDBOX'

function gravado(mensagem: string) {
  return (r: BillingSettingsView, v: Campos): EstadoCampos => {
    revalidatePath(PAGINA)
    return feito(mensagem, v, { version: String(r.version) })
  }
}

export const testarConexao = porAsaas({
  nomes: ['environment'],
  run: (admin, v, chave) => testAsaasConnection(admin, { environment: ambiente(v), apiKey: chave }),
  done: (r, v) => feito('Conexão confirmada.', v, { testAccount: r.accountName, testPix: r.pixKeyOk === null ? 'unknown' : r.pixKeyOk ? 'ok' : 'no' }),
})

export const conectarAsaas = porAsaas({
  nomes: ['environment'],
  run: (admin, v, chave) => connectAsaas(admin, { environment: ambiente(v), apiKey: chave }, versao(v), new Date()),
  done: gravado('Asaas conectado.'),
})

export const trocarChave = porAsaas({
  run: (admin, v, chave) => replaceAsaasKey(admin, { apiKey: chave }, versao(v), new Date()),
  done: gravado('Chave trocada.'),
})

export const reativarWebhook = porAsaas({
  run: (admin, v) => reactivateWebhook(admin, versao(v), new Date()),
  done: gravado('Webhook reativado.'),
})

export const desconectarAsaas = porAsaas({
  run: (admin, v) => disconnectAsaas(admin, versao(v), new Date()),
  done: gravado('Asaas desconectado.'),
})

/** Só no sandbox. O campo da confirmação é o do `ConfirmDialog` (`confirmName`); o domínio o chama de `confirm`. */
export const limparSandbox = porAsaas({
  nomes: ['confirmName'],
  mapa: { confirm: 'confirmName' },
  run: (admin, v) => clearSandboxData(admin, { confirm: v.confirmName ?? '' }, versao(v), new Date()),
  done: gravado('Dados de teste apagados.'),
})

/** Percentual digitado ("2", "2,5", "0.75") em pontos-base; o domínio confere o teto. */
function percentualEmBp(texto: string, campo: string, mensagem: string): number {
  const t = texto.trim()
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(t)) throw erroDeCampo(campo, mensagem)
  return Math.round(Number(t.replace(',', '.')) * 100)
}

/** Só inteiro decimal simples: "1e1", "0x10" e "1.5" viram NaN e o domínio recusa. */
const numero = (texto: string | undefined): number => {
  const t = (texto ?? '').trim()
  return /^\d{1,9}$/.test(t) ? Number(t) : Number.NaN
}

const CAMPOS_PADROES = { defaultValueCents: 'value', defaultDueDay: 'dueDay', defaultMethod: 'method', fineBp: 'fine', interestMonthBp: 'interest', suspensionReviewDays: 'reviewDays', payableWindowDays: 'payableDays' }

export const salvarPadroes = porAsaas({
  nomes: ['value', 'dueDay', 'method', 'fine', 'interest', 'reviewDays', 'payableDays', 'asaasNotifies'],
  mapa: CAMPOS_PADROES,
  run: (admin, v) => {
    const valor = (v.value ?? '').trim()
    const cents = valor === '' ? null : parseMoney(valor)
    if (valor !== '' && cents === null) throw erroDeCampo('value', 'Digite um valor em reais, por exemplo 89,90.')
    const dia = (v.dueDay ?? '').trim()
    const metodo = METODOS.find((m) => m === v.method) ?? null
    if ((v.method ?? '') !== '' && metodo === null) throw erroDeCampo('method', 'Escolha a forma de pagamento.')
    return saveBillingDefaults(
      admin,
      {
        defaultValueCents: cents,
        defaultDueDay: dia === '' ? null : numero(dia),
        defaultMethod: metodo,
        fineBp: percentualEmBp(v.fine ?? '', 'fine', 'Informe a multa em %, por exemplo 2 ou 1,5.'),
        interestMonthBp: percentualEmBp(v.interest ?? '', 'interest', 'Informe os juros em % ao mês, por exemplo 1.'),
        suspensionReviewDays: numero(v.reviewDays),
        payableWindowDays: numero(v.payableDays),
        asaasNotifies: v.asaasNotifies === 'on',
      },
      versao(v),
      new Date(),
    )
  },
  done: gravado('Padrões salvos.'),
})

const NOMES_REGUA = ETAPAS.flatMap((e) => [`days.${e}`, `text.${e}`])
const CAIXAS_REGUA = ETAPAS.map((e) => `enabled.${e}`)
/** O erro do domínio vem pela posição da etapa (`2.text`); o formulário usa o nome da etapa (`text.OVERDUE_1`). */
const MAPA_REGUA: Record<string, string> = Object.fromEntries(ETAPAS.flatMap((e, i) => ['days', 'text', 'enabled', 'step'].map((c) => [`${i}.${c}`, `${c}.${e}`])))

export const salvarRegua = porAsaas({
  nomes: NOMES_REGUA,
  caixas: CAIXAS_REGUA,
  mapa: MAPA_REGUA,
  run: (admin, v) => {
    const etapas: ReminderStepConfig[] = ETAPAS.map((step) => ({
      step,
      enabled: v[`enabled.${step}`] === 'on',
      days: ETAPAS_COM_DIAS.includes(step) ? numero(v[`days.${step}`]) : null,
      text: v[`text.${step}`] ?? '',
    }))
    return saveReminderSteps(admin, etapas, versao(v), new Date())
  },
  done: gravado('Régua salva.'),
})
