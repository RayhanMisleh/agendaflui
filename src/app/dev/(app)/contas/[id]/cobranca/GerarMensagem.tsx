'use client'
import { useActionState, useState } from 'react'
import type { BillingReminderStep } from '@/server/db/generated/client'
import { fineInterestText, renderMessage, whatsappUrl } from '@/server/domain/platform/billing/messages'
import { daysOverdue, OPEN_STATUSES, PAID_STATUSES } from '@/server/domain/platform/billing/status'
import { Button, CopyButton, Dialog, Field, FormErrors, Select } from '@/ui/components'
import { formatLocalDate, formatMoney } from '@/ui/format'
import { estadoInicial } from '../forms'
import type { AcaoConta } from '../forms'
import { ROTULOS_COBRANCA, useAvisando } from './Folha'

/** O mês que a mensagem fala (só o que ela usa). */
export type MesParaMensagem = { paymentId: string; month: string; valueCents: number; dueDate: string; status: string; version: number }

/** Tudo o que não muda de um mês para outro: a loja, o contato, o link e a régua configurada. */
export type ContextoMensagem = {
  storeName: string
  /** Primeiro nome do dono; sem dono ativo, cai para o nome da loja. */
  greetingName: string
  phone: string | null
  link: string | null
  today: string
  steps: { step: BillingReminderStep; enabled: boolean; days: number | null; text: string }[]
  fineBp: number
  interestMonthBp: number
}

export const ETAPA_ROTULO: Record<BillingReminderStep, string> = {
  BEFORE: 'Lembrete antes do vencimento',
  DUE_TODAY: 'No dia do vencimento',
  OVERDUE_1: 'Primeiro aviso de atraso',
  OVERDUE_2: 'Segundo aviso de atraso',
  OVERDUE_3: 'Último aviso de atraso',
  PAID: 'Pagamento recebido',
}

const ETAPAS_DE_TEMPO: BillingReminderStep[] = ['BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3']

/** As etapas que o domínio aceita marcar: as de tempo num mês em aberto, o agradecimento num mês pago. */
export function etapasDoMes(status: string): BillingReminderStep[] {
  if (OPEN_STATUSES.some((s) => s === status)) return ETAPAS_DE_TEMPO
  if (PAID_STATUSES.some((s) => s === status)) return ['PAID']
  return []
}

/** A etapa que a régua sugeriria hoje para o mês. */
function etapaSugerida(mes: MesParaMensagem, ctx: ContextoMensagem, etapas: BillingReminderStep[]): BillingReminderStep | null {
  if (etapas.length === 1) return etapas[0] ?? null
  const atraso = daysOverdue(mes.dueDate, ctx.today)
  if (atraso > 0) {
    const vencidas = ctx.steps.filter((s) => s.step.startsWith('OVERDUE') && (s.days ?? 0) <= atraso)
    return vencidas[vencidas.length - 1]?.step ?? 'OVERDUE_1'
  }
  return mes.dueDate === ctx.today ? 'DUE_TODAY' : 'BEFORE'
}

function motivoSemWhatsapp(ctx: ContextoMensagem): string {
  if (ctx.link === null) return 'Esta conta ainda não tem link de pagamento.'
  if (ctx.phone === null || ctx.phone.trim() === '') return 'Esta conta não tem telefone cadastrado.'
  return 'O telefone cadastrado parece inválido.'
}

function Corpo({ mes, ctx, marcar, onClose }: { mes: MesParaMensagem; ctx: ContextoMensagem; marcar: AcaoConta; onClose: () => void }) {
  const etapas = etapasDoMes(mes.status)
  const [etapa, setEtapa] = useState<BillingReminderStep | ''>(etapaSugerida(mes, ctx, etapas) ?? '')
  const comAviso = useAvisando(marcar, onClose)
  const [state, formAction, pending] = useActionState(comAviso, estadoInicial({}))
  const texto = ctx.steps.find((s) => s.step === etapa)?.text ?? ''
  const mensagem =
    etapa === ''
      ? ''
      : renderMessage(texto, {
          nome: ctx.greetingName,
          loja: ctx.storeName,
          valor: formatMoney(mes.valueCents),
          vencimento: formatLocalDate(mes.dueDate),
          mes: mes.month,
          link: ctx.link ?? '(link indisponível)',
          dias_atraso: String(daysOverdue(mes.dueDate, ctx.today)),
          multa_juros: fineInterestText(ctx.fineBp, ctx.interestMonthBp),
          valor_pago: formatMoney(mes.valueCents),
        })
  const url = ctx.link === null || mensagem === '' ? null : whatsappUrl(ctx.phone, mensagem)
  if (etapas.length === 0) return <p className="af-integration__help">Este mês não aceita aviso: só meses em aberto ou pagos entram na régua.</p>
  return (
    <div className="af-acctform">
      <Field label="Etapa">
        <Select value={etapa} onChange={(e) => setEtapa(etapas.find((s) => s === e.target.value) ?? '')}>
          {etapas.map((s) => (
            <option key={s} value={s}>
              {ETAPA_ROTULO[s]}
              {ctx.steps.find((x) => x.step === s)?.enabled === false ? ' (desligada na régua)' : ''}
            </option>
          ))}
        </Select>
      </Field>
      <div>
        <p className="af-integration__help">Mensagem pronta, com os dados do mês de {mes.month}</p>
        <pre className="af-integration__url af-integration__preview">{mensagem}</pre>
      </div>
      {url === null ? <p className="af-integration__help">WhatsApp indisponível: {motivoSemWhatsapp(ctx)} Você ainda pode copiar a mensagem.</p> : null}
      <FormErrors message={state.message} fields={state.fields} labels={ROTULOS_COBRANCA} />
      <form action={formAction} className="af-acctform__foot">
        <input type="hidden" name="paymentId" value={mes.paymentId} />
        <input type="hidden" name="step" value={etapa} />
        <CopyButton text={mensagem} label="Copiar mensagem" variant="secondary" />
        {url === null ? (
          <Button disabled>WhatsApp</Button>
        ) : (
          <a className="af-button af-button--secondary af-button--sm" href={url} target="_blank" rel="noopener noreferrer">
            <span className="af-button__label">WhatsApp</span>
          </a>
        )}
        <Button type="submit" variant="primary" loading={pending} disabled={etapa === ''}>
          Marcar como enviado
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Fechar
        </Button>
      </form>
    </div>
  )
}

/** Gera o texto de qualquer etapa para o mês, com copiar e WhatsApp; só "Marcar como enviado" grava (spec 7). */
export function GerarMensagem({ open, onClose, mes, ctx, marcar }: { open: boolean; onClose: () => void; mes: MesParaMensagem | null; ctx: ContextoMensagem; marcar: AcaoConta }) {
  return (
    <Dialog open={open && mes !== null} onClose={onClose} title="Gerar mensagem">
      {mes === null ? null : <Corpo key={mes.paymentId} mes={mes} ctx={ctx} marcar={marcar} onClose={onClose} />}
    </Dialog>
  )
}
