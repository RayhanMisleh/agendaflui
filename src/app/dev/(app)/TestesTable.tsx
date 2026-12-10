'use client'
import Link from 'next/link'
import type { TrialRow } from '@/server/domain/platform/billing/trial'
import { DataList, StatusDot } from '@/ui/components'
import type { DataColumn } from '@/ui/components'
import { formatLocalDate } from '@/ui/format'
import { maskPhone } from '@/shared/masks'

/** Telefone gravado com o 55 na frente, como se lê no Brasil. */
const telefone = (d: string): string => maskPhone(d.startsWith('55') && d.length >= 12 ? d.slice(2) : d)

function situacao(t: TrialRow): string {
  if (t.state === 'ended') return 'Teste acabou'
  return t.daysLeft === 1 ? 'Acaba hoje' : `Faltam ${t.daysLeft} dias`
}

const COLUNAS: DataColumn<TrialRow>[] = [
  {
    key: 'conta',
    header: 'Conta',
    primary: true,
    cell: (t) => (
      <Link href={`/contas/${t.businessId}/cobranca`} className="af-account__name">
        {t.businessName}
      </Link>
    ),
  },
  { key: 'situacao', header: 'Situação', nowrap: true, cell: (t) => <StatusDot tone={t.state === 'ended' ? 'warning' : 'success'} label={situacao(t)} /> },
  { key: 'ate', header: 'Grátis até', nowrap: true, cell: (t) => formatLocalDate(t.lastFreeDay) },
  {
    key: 'dono',
    header: 'Falar com',
    cell: (t) =>
      t.owner === null ? (
        'Sem dono ativo'
      ) : (
        <span className="af-acctcell">
          <span>{t.owner.name}</span>
          <span className="af-account__slug">{t.owner.phone ? telefone(t.owner.phone) : t.owner.email}</span>
        </span>
      ),
  },
  { key: 'cobranca', header: 'Cobrança', nowrap: true, cell: (t) => (t.billed ? 'Link gerado' : 'Falta gerar o link') },
]

/** Testes que acabam em até 7 dias e os que acabaram sem cobrança; o nome leva à aba Cobrança da conta. */
export function TestesTable({ testes }: { testes: TrialRow[] }) {
  return <DataList label="Testes grátis" columns={COLUNAS} rows={testes} rowKey={(t) => t.businessId} empty={null} />
}
