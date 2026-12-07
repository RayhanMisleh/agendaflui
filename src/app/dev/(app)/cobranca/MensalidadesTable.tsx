'use client'
import { useRouter } from 'next/navigation'
import type { PaymentRow } from '@/server/domain/platform/billing/queries'
import { formatDate } from '@/server/time'
import { DataList, StatusBadge } from '@/ui/components'
import type { DataColumn } from '@/ui/components'
import { formatLocalDate, formatMoney } from '@/ui/format'
import { ETAPA_ROTULO } from '../contas/[id]/cobranca/GerarMensagem'
import { STATUS_DO_MES, pagoEmRotulo } from '../contas/[id]/cobranca/rotulos'

const FUSO = 'America/Sao_Paulo'

/** Uma linha por mês de mensalidade; clicar abre a aba Cobrança da loja. */
export function MensalidadesTable({ meses, vazio }: { meses: PaymentRow[]; vazio: React.ReactNode }) {
  const router = useRouter()
  const colunas: DataColumn<PaymentRow>[] = [
    { key: 'loja', header: 'Loja', primary: true, cell: (p) => p.businessName },
    { key: 'mes', header: 'Mês', nowrap: true, cell: (p) => p.month },
    { key: 'valor', header: 'Valor', nowrap: true, align: 'end', cell: (p) => formatMoney(p.valueCents) },
    { key: 'venc', header: 'Vencimento', nowrap: true, cell: (p) => formatLocalDate(p.dueDate) },
    { key: 'status', header: 'Situação', nowrap: true, cell: (p) => <StatusBadge tone={STATUS_DO_MES[p.status].tone}>{STATUS_DO_MES[p.status].label}</StatusBadge> },
    { key: 'pago', header: 'Pago em', nowrap: true, cell: (p) => pagoEmRotulo(p.status, p.paidAt, (d) => formatDate(d, FUSO)) },
    { key: 'aviso', header: 'Último aviso', cell: (p) => (p.lastReminder === null ? 'Nenhum' : `${ETAPA_ROTULO[p.lastReminder.step]}, ${formatDate(p.lastReminder.at, FUSO)}`) },
  ]
  return (
    <DataList
      label="Mensalidades"
      columns={colunas}
      rows={meses}
      rowKey={(p) => p.paymentId}
      onRowClick={(p) => router.push(`/contas/${p.businessId}/cobranca`)}
      stack="lg"
      empty={vazio}
    />
  )
}
