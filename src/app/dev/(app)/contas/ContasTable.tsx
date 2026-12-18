'use client'
import Link from 'next/link'
import { useActionState } from 'react'
import { ArrowRight, DoorOpen } from 'lucide-react'
import { Button, DataList, LinkButton, StatusDot, businessStatusDot } from '@/ui/components'
import type { BusinessStatusKey, DataColumn } from '@/ui/components'
import type { BillingSituation } from '@/server/domain/platform/billing/queries'
import type { FormState } from '@/app/_lib/form-state'
import { TOM_DA_SITUACAO, textoDaSituacao } from './[id]/cobranca/MensalidadeAtiva'
import { entrarComo } from './actions'

export type ContaLinha = {
  id: string
  name: string
  slug: string
  status: BusinessStatusKey
  ownerName: string | null
  unitCount: number
  isFranchise: boolean
  /** A situação da mensalidade; `null` quando a consulta falhou (a coluna mostra "Sem dado"). */
  mensalidade: BillingSituation | null
}

type EntrarState = FormState<{ businessId: string }>

function EntrarComo({ conta }: { conta: ContaLinha }) {
  const inicial: EntrarState = { ok: false, message: null, fields: {}, values: { businessId: conta.id } }
  const [state, action, pending] = useActionState(entrarComo, inicial)
  if (conta.status === 'ARCHIVED') {
    return (
      <Button size="sm" variant="secondary" disabled title="Reative a conta para entrar como suporte." icon={<DoorOpen size={16} />}>
        Entrar como
      </Button>
    )
  }
  return (
    <form action={action}>
      <input type="hidden" name="businessId" value={conta.id} />
      <Button type="submit" size="sm" variant="secondary" loading={pending} icon={<DoorOpen size={16} />} aria-label={`Entrar como suporte em ${conta.name}`}>
        Entrar como
      </Button>
      {state.message ? (
        <p role="alert" className="af-rowerror">
          {state.message}
        </p>
      ) : null}
    </form>
  )
}

const COLUNAS: DataColumn<ContaLinha>[] = [
  {
    key: 'conta',
    header: 'Conta',
    primary: true,
    cell: (c) => (
      <span className="af-acctcell">
        <Link href={`/contas/${c.id}`} className="af-account__name">
          {c.name}
        </Link>
        <span className="af-account__slug">
          {c.slug}
          {c.unitCount >= 2 ? ` · ${c.unitCount} unidades` : ''}
          {c.isFranchise ? ' · Franquia' : ''}
        </span>
      </span>
    ),
  },
  { key: 'situacao', header: 'Situação', nowrap: true, cell: (c) => <StatusDot {...businessStatusDot(c.status)} /> },
  { key: 'dono', header: 'Dono', cell: (c) => c.ownerName ?? 'Sem dono ativo' },
  {
    key: 'mensalidade',
    header: 'Mensalidade',
    nowrap: true,
    wide: true,
    cell: (c) => (c.mensalidade === null ? 'Sem dado' : <StatusDot tone={TOM_DA_SITUACAO[c.mensalidade.kind]} label={textoDaSituacao(c.mensalidade)} />),
  },
  {
    key: 'acoes',
    header: <span className="af-sr">Ações</span>,
    actions: true,
    cell: (c) => (
      <span className="af-rowactions">
        <LinkButton href={`/contas/${c.id}`} size="sm" variant="secondary" icon={<ArrowRight size={16} />}>
          Abrir
        </LinkButton>
        <EntrarComo conta={c} />
      </span>
    ),
  },
]

/** A lista de contas: tabela no computador e cartões no celular (DataList). O texto da linha é o nome da conta. */
export function ContasTable({ contas, vazio }: { contas: ContaLinha[]; vazio: React.ReactNode }) {
  return <DataList label="Contas" columns={COLUNAS} rows={contas} rowKey={(c) => c.id} empty={vazio} />
}
