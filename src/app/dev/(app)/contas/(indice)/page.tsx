import type { Metadata } from 'next'
import { Plus } from 'lucide-react'
import { requirePlatformAdmin } from '@/server/auth/guards'
import { DomainError } from '@/server/domain/errors'
import { billingSituations } from '@/server/domain/platform/billing/queries'
import type { BillingSituation } from '@/server/domain/platform/billing/queries'
import { listBusinesses } from '@/server/domain/platform/businesses'
import type { BusinessStatus } from '@/server/domain/platform/businesses'
import { Card, EmptyState, LinkButton, NavTabs, Pagination, SearchBar } from '@/ui/components'
import { ShellPage } from '@/ui/shells'
import { um } from '@/app/_lib/params'
import { ContasTable } from '../ContasTable'

export const metadata: Metadata = { title: 'Contas | Agenda Flui' }

const SITUACOES: BusinessStatus[] = ['ACTIVE', 'SUSPENDED', 'ARCHIVED']
const FILTRO_SITUACAO = [
  { value: '', label: 'Todas' },
  { value: 'ACTIVE', label: 'Ativas' },
  { value: 'SUSPENDED', label: 'Suspensas' },
  { value: 'ARCHIVED', label: 'Arquivadas' },
]

/** O endereço da lista com a busca e a situação escolhidas (sem cursor: trocar o filtro recomeça a lista). */
function enderecoDaLista(search: string, status: string): string {
  const p = new URLSearchParams()
  if (search) p.set('search', search)
  if (status) p.set('status', status)
  const q = p.toString()
  return q ? `/contas?${q}` : '/contas'
}

/** A situação da mensalidade das contas da página, numa consulta só; se falhar, a coluna mostra "Sem dado" e a lista segue. */
async function situacoesDaPagina(admin: Awaited<ReturnType<typeof requirePlatformAdmin>>, ids: string[]): Promise<Record<string, BillingSituation> | null> {
  if (ids.length === 0) return {}
  try {
    return await billingSituations(admin, ids, new Date())
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'billing_situations_failed', error: err instanceof Error ? err.name : 'unknown' }))
    return null
  }
}

export default async function ContasPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requirePlatformAdmin()
  const q = await searchParams
  const search = um(q.search).trim().slice(0, 100)
  const status = SITUACOES.find((s) => s === um(q.status))
  const cursor = um(q.cursor) || null
  // Volta de "Apagar de vez": a conta já não existe, só o aviso.
  const apagada = um(q.apagada) === '1'

  let pagina: Awaited<ReturnType<typeof listBusinesses>> | null = null
  let aviso: string | null = null
  try {
    pagina = await listBusinesses(admin, { ...(search ? { search } : {}), ...(status ? { status } : {}), ...(cursor ? { cursor } : {}), limit: 50 })
  } catch (err) {
    if (!(err instanceof DomainError) || err.code !== 'validation') throw err
    aviso = err.message
  }

  const filtrado = search !== '' || status !== undefined
  const params = { search: search || undefined, status }
  const itens = pagina?.items ?? []
  const situacoes = await situacoesDaPagina(admin, itens.map((c) => c.id))
  const contas = itens.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    status: c.status,
    ownerName: c.ownerName,
    unitCount: c.unitCount,
    isFranchise: c.isFranchise,
    mensalidade: situacoes?.[c.id] ?? null,
  }))

  const vazio = aviso ? (
    <EmptyState
      title="Esta página da lista não existe mais"
      description={aviso}
      action={<LinkButton href="/contas">Voltar ao início da lista</LinkButton>}
    />
  ) : filtrado ? (
    <EmptyState
      title="Nenhuma conta encontrada"
      description="Nada combina com a busca. Confira a grafia, tente só parte do nome ou do e-mail do dono, ou mude a situação."
      action={<LinkButton href="/contas">Limpar busca</LinkButton>}
    />
  ) : (
    <EmptyState
      title="Nenhuma conta ainda"
      description="Crie a primeira conta: você escolhe a marca, os termos e o dono, e o convite sai por e-mail."
      action={
        <LinkButton href="/contas/nova" variant="primary" icon={<Plus size={18} />}>
          Criar a primeira conta
        </LinkButton>
      }
    />
  )

  return (
    <ShellPage
      title="Contas"
      actions={
        <LinkButton href="/contas/nova" variant="primary" icon={<Plus size={18} />}>
          Criar conta
        </LinkButton>
      }
    >
      {apagada ? (
        <p role="status" className="af-acctform__ok">
          Conta apagada de vez.
        </p>
      ) : null}
      <Card className="af-listpanel">
        <SearchBar
          action="/contas"
          label="Buscar contas"
          placeholder="Nome, identificador ou e-mail"
          query={search}
          filters={[]}
          {...(status ? { hidden: { status } } : {})}
          clearHref="/contas"
        />
        <NavTabs
          label="Situação das contas"
          items={FILTRO_SITUACAO.map((f) => ({ id: f.value || 'todas', label: f.label, href: enderecoDaLista(search, f.value), active: (status ?? '') === f.value }))}
        />
        <ContasTable contas={contas} vazio={vazio} />
        {contas.length > 0 ? (
          <p className="af-listpanel__summary">
            {contas.length === 1 ? '1 conta nesta página.' : `${contas.length} contas nesta página.`}
            {filtrado ? ' A lista está filtrada.' : ''}
          </p>
        ) : null}
        <Pagination basePath="/contas" params={params} cursor={cursor} nextCursor={pagina?.nextCursor ?? null} />
      </Card>
    </ShellPage>
  )
}
