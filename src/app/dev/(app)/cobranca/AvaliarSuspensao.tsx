'use client'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import type { SuspensionReview } from '@/server/domain/platform/billing/queries'
import { formatDate } from '@/server/time'
import { DataList, EmptyHint, EmptyState, LinkButton } from '@/ui/components'
import type { DataColumn } from '@/ui/components'
import { formatMoney } from '@/ui/format'
import { ETAPA_ROTULO } from '../contas/[id]/cobranca/GerarMensagem'

const FUSO = 'America/Sao_Paulo'

type Atrasada = SuspensionReview['overdue'][number]
type Paga = SuspensionReview['paidSuspended'][number]

const link = (id: string) => `/contas/${id}/cobranca`

const COLUNAS_ATRASO: DataColumn<Atrasada>[] = [
  {
    key: 'loja',
    header: 'Loja',
    primary: true,
    cell: (l) => (
      <Link href={link(l.businessId)} className="af-account__name">
        {l.businessName}
      </Link>
    ),
  },
  { key: 'valor', header: 'Em atraso', nowrap: true, align: 'end', cell: (l) => formatMoney(l.overdueCents) },
  { key: 'dias', header: 'Dias', nowrap: true, align: 'end', cell: (l) => l.daysOverdue },
  { key: 'aviso', header: 'Último aviso', cell: (l) => (l.lastReminder === null ? 'Nenhum' : `${ETAPA_ROTULO[l.lastReminder.step]}, ${formatDate(l.lastReminder.at, FUSO)}`) },
  {
    key: 'acoes',
    header: <span className="af-sr">Ações</span>,
    actions: true,
    cell: (l) => (
      <LinkButton href={link(l.businessId)} size="sm" variant="secondary" icon={<ArrowRight size={16} />}>
        Avaliar
      </LinkButton>
    ),
  },
]

const COLUNAS_PAGA: DataColumn<Paga>[] = [
  {
    key: 'loja',
    header: 'Loja',
    primary: true,
    cell: (l) => (
      <Link href={link(l.businessId)} className="af-account__name">
        {l.businessName}
      </Link>
    ),
  },
  { key: 'situacao', header: 'Situação', cell: () => 'Pagou, pode reativar' },
  {
    key: 'acoes',
    header: <span className="af-sr">Ações</span>,
    actions: true,
    cell: (l) => (
      <LinkButton href={`/contas/${l.businessId}`} size="sm" variant="secondary" icon={<ArrowRight size={16} />}>
        Abrir a conta
      </LinkButton>
    ),
  },
]

/** Lojas ativas com mensalidade vencida há tempo demais, e lojas suspensas que já não devem nada. */
export function AvaliarSuspensao({ revisao, dias }: { revisao: SuspensionReview; dias: number | null }) {
  if (revisao.overdue.length === 0 && revisao.paidSuspended.length === 0) {
    return <EmptyState title="Nenhuma loja para avaliar" description="Quando uma loja ativa passar muito tempo com mensalidade vencida, ou uma loja suspensa pagar tudo, ela aparece aqui." />
  }
  return (
    <div className="af-global">
      <section aria-labelledby="susp-atraso">
        <h3 id="susp-atraso" className="af-section__title">
          Mensalidade em atraso
        </h3>
        <DataList label="Lojas com mensalidade em atraso" columns={COLUNAS_ATRASO} rows={revisao.overdue} rowKey={(l) => l.businessId} empty={<EmptyHint>Nenhuma loja ativa passou do prazo{dias === null ? '' : ` de ${dias} dias`}.</EmptyHint>} />
      </section>
      <section aria-labelledby="susp-paga">
        <h3 id="susp-paga" className="af-section__title">
          Suspensas que pagaram
        </h3>
        <DataList label="Lojas suspensas que pagaram" columns={COLUNAS_PAGA} rows={revisao.paidSuspended} rowKey={(l) => l.businessId} empty={<EmptyHint>Nenhuma loja suspensa está em dia.</EmptyHint>} />
      </section>
    </div>
  )
}
