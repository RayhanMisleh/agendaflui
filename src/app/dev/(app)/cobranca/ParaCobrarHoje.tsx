'use client'
import Link from 'next/link'
import { useActionState } from 'react'
import { Check, SkipForward } from 'lucide-react'
import type { QueueRow } from '@/server/domain/platform/billing/queries'
import { Button, CopyButton, DataList, EmptyState } from '@/ui/components'
import type { DataColumn } from '@/ui/components'
import { formatLocalDate, formatMoney } from '@/ui/format'
import { estadoInicial } from '../contas/[id]/forms'
import type { AcaoConta } from '../contas/[id]/forms'
import { ETAPA_ROTULO } from '../contas/[id]/cobranca/GerarMensagem'

const dias = (n: number): string => `${n} ${n === 1 ? 'dia' : 'dias'}`

/** "Vencida há X dias"; vazio quando o mês ainda não venceu. */
function prazo(r: QueueRow): string {
  return r.daysOverdue > 0 ? `Vencida há ${dias(r.daysOverdue)}` : ''
}

/** Um botão da linha (enviado ou pular): o mês, a etapa e a situação seguem como valores do formulário. */
function BotaoDeAviso({ r, status, acao, children }: { r: QueueRow; status: 'SENT' | 'SKIPPED'; acao: AcaoConta; children: string }) {
  const [state, action, pending] = useActionState(acao, estadoInicial({}))
  return (
    <form action={action}>
      <input type="hidden" name="paymentId" value={r.paymentId} />
      <input type="hidden" name="step" value={r.step} />
      <input type="hidden" name="status" value={status} />
      <Button type="submit" size="sm" variant={status === 'SENT' ? 'primary' : 'ghost'} loading={pending} icon={status === 'SENT' ? <Check size={16} /> : <SkipForward size={16} />} aria-label={`${children}: ${r.businessName}`}>
        {children}
      </Button>
      {state.message && !state.ok ? (
        <p role="alert" className="af-rowerror">
          {state.message}
        </p>
      ) : null}
    </form>
  )
}

function Whatsapp({ r }: { r: QueueRow }) {
  if (r.whatsappUrl === null) {
    return (
      <>
        <Button size="sm" variant="secondary" disabled title={r.whatsappDisabledReason ?? undefined}>
          WhatsApp
        </Button>
        <span className="af-account__slug">{r.whatsappDisabledReason}</span>
      </>
    )
  }
  return (
    <a className="af-button af-button--secondary af-button--sm" href={r.whatsappUrl} target="_blank" rel="noopener noreferrer" aria-label={`Abrir o WhatsApp: ${r.businessName}`}>
      <span className="af-button__label">WhatsApp</span>
    </a>
  )
}

function colunas(acao: AcaoConta): DataColumn<QueueRow>[] {
  return [
    {
      key: 'loja',
      header: 'Loja',
      primary: true,
      cell: (r) => (
        <Link href={`/contas/${r.businessId}/cobranca`} className="af-account__name">
          {r.businessName}
        </Link>
      ),
    },
    {
      key: 'dono',
      header: 'Dono',
      cell: (r) => (
        <span className="af-acctcell">
          <span>{r.ownerFirstName}</span>
          <span className="af-account__slug">{r.phone ?? 'Sem telefone'}</span>
        </span>
      ),
    },
    { key: 'mes', header: 'Mês', nowrap: true, cell: (r) => r.month },
    { key: 'valor', header: 'Valor', nowrap: true, align: 'end', cell: (r) => formatMoney(r.valueCents) },
    {
      key: 'venc',
      header: 'Vencimento',
      nowrap: true,
      cell: (r) => (
        <span className="af-acctcell">
          <span>{formatLocalDate(r.dueDate)}</span>
          {prazo(r) === '' ? null : <span className="af-account__slug">{prazo(r)}</span>}
        </span>
      ),
    },
    { key: 'etapa', header: 'Etapa', cell: (r) => ETAPA_ROTULO[r.step] },
    {
      key: 'acoes',
      header: <span className="af-sr">Ações</span>,
      actions: true,
      cell: (r) => (
        <span className="af-rowactions">
          <CopyButton text={r.message} label="Copiar mensagem" variant="secondary" />
          <Whatsapp r={r} />
          <BotaoDeAviso r={r} status="SENT" acao={acao}>
            Marcar como enviado
          </BotaoDeAviso>
          <BotaoDeAviso r={r} status="SKIPPED" acao={acao}>
            Pular
          </BotaoDeAviso>
        </span>
      ),
    },
  ]
}

/** A fila do dia: uma linha por loja, com a mensagem pronta. Marcar ou pular tira a linha da fila. */
export function ParaCobrarHoje({ fila, acao }: { fila: QueueRow[]; acao: AcaoConta }) {
  return (
    <DataList
      label="Para cobrar hoje"
      columns={colunas(acao)}
      rows={fila}
      rowKey={(r) => r.paymentId}
      stack="lg"
      empty={<EmptyState title="Nada para cobrar hoje" description="Quando uma mensalidade chegar a uma etapa da régua, a loja aparece aqui com a mensagem pronta." />}
    />
  )
}
