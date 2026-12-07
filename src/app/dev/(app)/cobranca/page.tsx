import type { Metadata } from 'next'
import { requirePlatformAdmin } from '@/server/auth/guards'
import { DomainError } from '@/server/domain/errors'
import { billingKpis, listPayments, reminderQueue, suspensionReview } from '@/server/domain/platform/billing/queries'
import type { PaymentFilter } from '@/server/domain/platform/billing/queries'
import { getBillingSettings } from '@/server/domain/platform/billing/settings'
import { Card, EmptyState, LinkButton, NavTabs, Pagination } from '@/ui/components'
import { ShellPage } from '@/ui/shells'
import { um } from '@/app/_lib/params'
import { AvaliarSuspensao } from './AvaliarSuspensao'
import { ABAS_COBRANCA, CobrancaTabs } from './CobrancaTabs'
import type { AbaCobranca } from './CobrancaTabs'
import { Filtros } from './Filtros'
import { KpiRow } from './KpiRow'
import { MensalidadesTable } from './MensalidadesTable'
import { ParaCobrarHoje } from './ParaCobrarHoje'
import { marcarAviso } from './actions'
import { FORMA_DO_MES, STATUS_DO_MES } from '../contas/[id]/cobranca/rotulos'

export const metadata: Metadata = { title: 'Cobrança | Agenda Flui' }

const FILTROS_DA_LISTA = [
  { id: 'todas', label: 'Todas', tab: 'all' },
  { id: 'pagar', label: 'A pagar', tab: 'payable' },
  { id: 'vencidas', label: 'Vencidas', tab: 'overdue' },
  { id: 'pagas', label: 'Pagas', tab: 'paid' },
] as const

const KPIS: readonly NonNullable<PaymentFilter['kpi']>[] = ['toReceive', 'received', 'overdue', 'next7']
const NOME_DO_KPI: Record<NonNullable<PaymentFilter['kpi']>, string> = { toReceive: 'A receber no mês', received: 'Recebido no mês', overdue: 'Vencido', next7: 'Próximos 7 dias' }

type Params = Record<string, string | undefined>

/** O endereço da lista de meses com os filtros escolhidos (sem cursor: mudar o filtro recomeça a lista). */
function enderecoDaLista(p: Params): string {
  const q = new URLSearchParams({ aba: 'mensalidades' })
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== '') q.set(k, v)
  return `/cobranca?${q.toString()}`
}

export default async function CobrancaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requirePlatformAdmin()
  const q = await searchParams
  const aba: AbaCobranca = ABAS_COBRANCA.find((a) => a === um(q.aba)) ?? 'hoje'
  const agora = new Date()
  const [kpis, fila, revisao] = await Promise.all([billingKpis(admin, agora), reminderQueue(admin, agora), suspensionReview(admin, agora)])
  const noSuspensao = revisao.overdue.length + revisao.paidSuspended.length
  const titulo = fila.length > 0 ? `(${fila.length}) Cobrança | Agenda Flui` : 'Cobrança | Agenda Flui'

  let corpo: React.ReactNode
  if (aba === 'hoje') {
    corpo = <ParaCobrarHoje fila={fila} acao={marcarAviso} />
  } else if (aba === 'suspensao') {
    const config = await getBillingSettings(admin)
    corpo = <AvaliarSuspensao revisao={revisao} dias={config.suspensionReviewDays} />
  } else {
    const filtro = FILTROS_DA_LISTA.find((f) => f.id === um(q.filtro)) ?? FILTROS_DA_LISTA[0]
    const valores = {
      busca: um(q.busca).trim().slice(0, 100),
      status: Object.hasOwn(STATUS_DO_MES, um(q.status)) ? um(q.status) : '',
      forma: Object.hasOwn(FORMA_DO_MES, um(q.forma)) ? um(q.forma) : '',
      de: um(q.de),
      ate: um(q.ate),
    }
    const kpi = KPIS.find((k) => k === um(q.kpi))
    const cursor = um(q.cursor) || null
    const params: Params = { ...valores, filtro: filtro.id === 'todas' ? undefined : filtro.id, kpi }
    const status = Object.keys(STATUS_DO_MES).find((s) => s === valores.status)
    const forma = Object.keys(FORMA_DO_MES).find((f) => f === valores.forma)
    const filtroDaLista: PaymentFilter = {
      tab: filtro.tab,
      ...(valores.busca ? { search: valores.busca } : {}),
      ...(status ? { status: status as NonNullable<PaymentFilter['status']> } : {}),
      ...(forma ? { method: forma as NonNullable<PaymentFilter['method']> } : {}),
      ...(valores.de ? { dueFrom: valores.de } : {}),
      ...(valores.ate ? { dueTo: valores.ate } : {}),
      ...(kpi ? { kpi } : {}),
    }
    let pagina: Awaited<ReturnType<typeof listPayments>> | null = null
    let aviso: string | null = null
    try {
      pagina = await listPayments(admin, filtroDaLista, cursor, agora)
    } catch (err) {
      if (!(err instanceof DomainError) || err.code !== 'validation') throw err
      aviso = err.fields ? Object.values(err.fields).join(' ') || err.message : err.message
    }
    const filtrado = Object.values(valores).some((v) => v !== '') || kpi !== undefined
    const vazio = aviso ? (
      <EmptyState title="Não deu para montar a lista" description={aviso} action={<LinkButton href="/cobranca?aba=mensalidades">Limpar filtros</LinkButton>} />
    ) : filtrado ? (
      <EmptyState title="Nenhuma mensalidade encontrada" description="Nada combina com os filtros. Confira a busca e as datas." action={<LinkButton href={enderecoDaLista({ filtro: params.filtro })}>Limpar filtros</LinkButton>} />
    ) : (
      <EmptyState title="Nenhuma mensalidade ainda" description="Os meses aparecem aqui depois que você ativa a mensalidade de uma loja, na aba Cobrança dela." />
    )
    const meses = pagina?.rows ?? []
    corpo = (
      <>
        <Filtros valores={valores} filtro={params.filtro ?? ''} kpi={kpi ?? ''} />
        {kpi ? <p className="af-listpanel__summary">Filtrando por: {NOME_DO_KPI[kpi]}.</p> : null}
        <NavTabs
          label="Situação dos meses"
          items={FILTROS_DA_LISTA.map((f) => ({ id: f.id, label: f.label, href: enderecoDaLista({ ...params, filtro: f.id === 'todas' ? undefined : f.id }), active: f.id === filtro.id }))}
        />
        <MensalidadesTable meses={meses} vazio={vazio} />
        {meses.length > 0 ? <p className="af-listpanel__summary">{meses.length === 1 ? '1 mensalidade nesta página.' : `${meses.length} mensalidades nesta página.`}</p> : null}
        <Pagination basePath="/cobranca" params={{ aba: 'mensalidades', ...params }} cursor={cursor} nextCursor={pagina?.nextCursor ?? null} />
      </>
    )
  }

  return (
    <ShellPage title="Cobrança">
      <title>{titulo}</title>
      <div className="af-global">
        <KpiRow kpis={kpis} />
        <Card className="af-listpanel">
          <CobrancaTabs aba={aba} hoje={fila.length} suspensao={noSuspensao} />
          {corpo}
        </Card>
      </div>
    </ShellPage>
  )
}
