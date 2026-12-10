'use server'
import { revalidatePath } from 'next/cache'
import {
  clearSandboxData,
  connectAsaas,
  disconnectAsaas,
  reactivateWebhook,
  replaceAsaasKey,
  saveBillingDefaults,
  testAsaasConnection,
} from '@/server/domain/platform/billing/settings'
import type { BillingSettingsView } from '@/server/domain/platform/billing/settings'
import { erroDeCampo, feito, ler, renomear } from '@/app/_lib/campos'
import type { Campos, EstadoCampos } from '@/app/_lib/campos'
import { adminAction } from '../../_lib/action'
import type { PlatformAdminActor } from '../../_lib/action'

/*
 * Ações da tela Configurações > Asaas. A chave de API digitada passa por aqui só até o domínio: ela NUNCA entra em `values` (o
 * estado do formulário que volta ao navegador), nem em erro, nem em log. O guarda de admin roda em toda execução, antes de
 * ler o formulário. Cada ação grava e revalida a página.
 */

const PAGINA = '/dev/configuracoes/asaas'
const AMBIENTES = ['SANDBOX', 'PRODUCTION'] as const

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

const CAMPOS_PADROES = { fineBp: 'fine', interestMonthBp: 'interest', payableWindowDays: 'payableDays' }

export const salvarPadroes = porAsaas({
  nomes: ['fine', 'interest', 'payableDays', 'asaasNotifies'],
  mapa: CAMPOS_PADROES,
  run: (admin, v) => {
    return saveBillingDefaults(
      admin,
      {
        fineBp: percentualEmBp(v.fine ?? '', 'fine', 'Informe a multa em %, por exemplo 2 ou 1,5.'),
        interestMonthBp: percentualEmBp(v.interest ?? '', 'interest', 'Informe os juros em % ao mês, por exemplo 1.'),
        payableWindowDays: numero(v.payableDays),
        asaasNotifies: v.asaasNotifies === 'on',
      },
      versao(v),
      new Date(),
    )
  },
  done: gravado('Configuração salva.'),
})
