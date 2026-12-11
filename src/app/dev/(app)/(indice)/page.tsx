import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, Plus } from 'lucide-react'
import { requirePlatformAdmin } from '@/server/auth/guards'
import { billingKpis, billingOverview } from '@/server/domain/platform/billing/queries'
import { trialsToWatch } from '@/server/domain/platform/billing/trial'
import { getOverview } from '@/server/domain/platform/metrics'
import { formatBrl } from '@/server/notifications/render'
import { Card, EmptyState, LinkButton, StatNumber, StatTile } from '@/ui/components'
import type { TrendInfo } from '@/ui/components'
import { formatInt } from '@/ui/format'
import { ShellPage } from '@/ui/shells'
import { HorariosNota } from '../_lib/HorariosNota'
import { quando } from '../_lib/format'
import { QuietTable } from '../QuietTable'
import { TestesTable } from '../TestesTable'

export const metadata: Metadata = { title: 'Visão geral | Agenda Flui' }

/** Tendência numa linha: o mês até hoje contra o mesmo trecho do mês passado (a seção explica a conta). */
function tendencia(t: { current: number; previousSamePeriod: number }, fmt: (n: number) => string = (n) => formatInt(n)): TrendInfo {
  const diff = t.current - t.previousSamePeriod
  if (diff === 0) return { direction: 'same', text: 'igual ao mês passado' }
  return diff > 0 ? { direction: 'up', text: `${fmt(diff)} a mais que no mês passado` } : { direction: 'down', text: `${fmt(-diff)} a menos que no mês passado` }
}

/** Os números do bloco Cobrança; se falharem, o bloco some e o resto da visão geral continua (só o nome do erro vai para o log). */
async function cobrancaDoDia(admin: Awaited<ReturnType<typeof requirePlatformAdmin>>, agora: Date) {
  try {
    const [dia, kpis] = await Promise.all([billingOverview(admin, agora), billingKpis(admin, agora)])
    return { ...dia, toReceiveMonthCents: kpis.toReceiveMonthCents, receivedMonthCents: kpis.receivedMonthCents }
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'billing_overview_failed', error: err instanceof Error ? err.name : 'unknown' }))
    return null
  }
}

/** Os testes grátis para acompanhar; se a consulta falhar, o bloco some e o resto continua. */
async function testesParaVer(admin: Awaited<ReturnType<typeof requirePlatformAdmin>>, agora: Date) {
  try {
    return await trialsToWatch(admin, agora)
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'trials_overview_failed', error: err instanceof Error ? err.name : 'unknown' }))
    return { rows: [], total: 0 }
  }
}

export default async function VisaoGeralPage() {
  const admin = await requirePlatformAdmin()
  const agora = new Date()
  const [o, cobranca, testes] = await Promise.all([getOverview(admin, agora), cobrancaDoDia(admin, agora), testesParaVer(admin, agora)])
  const total = o.accounts.active + o.accounts.suspended + o.accounts.archived
  const criar = (
    <LinkButton href="/contas/nova" variant="primary" icon={<Plus size={18} />}>
      Criar conta
    </LinkButton>
  )

  if (total === 0) {
    return (
      <ShellPage title="Visão geral" actions={criar}>
        <Card className="af-listpanel">
          <EmptyState
            title="Ainda não há dados para mostrar"
            description="Crie a primeira conta: você escolhe a marca, os termos e o dono, e os números começam a andar assim que houver agendamentos."
            action={
              <LinkButton href="/contas/nova" variant="primary" icon={<Plus size={18} />}>
                Criar a primeira conta
              </LinkButton>
            }
          />
        </Card>
      </ShellPage>
    )
  }

  const quietas = o.quietAccounts.map((c) => ({ id: c.id, name: c.name, ultima: c.lastActivityAt ? quando(c.lastActivityAt) : null }))

  return (
    <ShellPage title="Visão geral" actions={criar}>
      <div className="af-overview">
        {o.skippedAccounts > 0 ? (
          <p className="af-wizard__note" role="note">
            {o.skippedAccounts === 1
              ? '1 conta ficou fora dos números porque o fuso horário dela está inválido.'
              : `${formatInt(o.skippedAccounts)} contas ficaram fora dos números porque o fuso horário delas está inválido.`}
          </p>
        ) : null}

        <Card as="section" variant="block" bubbles aria-labelledby="vg-hoje" className="af-hero">
          <h2 id="vg-hoje" className="af-hero__title">
            Hoje na plataforma
          </h2>
          <div className="af-hero__numbers">
            <StatNumber label="Agendamentos hoje" value={o.appointments.today} />
            <StatNumber label="Contas ativas" value={o.accounts.active} />
          </div>
          <p className="af-hero__note">
            {formatInt(o.accounts.newLast30d)} {o.accounts.newLast30d === 1 ? 'conta nova' : 'contas novas'} em 30 dias, {formatInt(o.accounts.suspended)}{' '}
            {o.accounts.suspended === 1 ? 'suspensa' : 'suspensas'} e {formatInt(o.accounts.archived)} {o.accounts.archived === 1 ? 'arquivada' : 'arquivadas'}.
          </p>
        </Card>

        <section aria-labelledby="vg-mes" className="af-overview__section">
          <h3 id="vg-mes" className="af-section__title">
            Este mês
          </h3>
          <p className="af-section__help">Cada número se compara ao mesmo trecho do mês passado, para não pesar um mês pela metade contra um mês inteiro.</p>
          <div className="af-tiles">
            <Card>
              <StatTile size="md" label="Agendamentos no mês" value={o.appointments.month.current} trend={tendencia(o.appointments.month)} />
            </Card>
            <Card>
              <StatTile size="md" label="Receita no mês" value={o.revenueCents.month.current} format="brl" trend={tendencia(o.revenueCents.month, formatBrl)} />
            </Card>
            {o.store.accounts > 0 ? (
              <>
                <Card>
                  <StatTile size="md" label="Pedidos pagos da loja" value={o.store.paidOrders.current} trend={tendencia(o.store.paidOrders)} />
                </Card>
                <Card>
                  <StatTile size="md" label="Receita da loja" value={o.store.revenueCents.current} format="brl" trend={tendencia(o.store.revenueCents, formatBrl)} />
                </Card>
              </>
            ) : null}
            <Card>
              <StatTile size="md" label="Clientes novos" value={o.customers.newMonth.current} trend={tendencia(o.customers.newMonth)} />
            </Card>
            <Card>
              <StatTile size="md" label="Clientes cadastrados" value={o.customers.total} />
            </Card>
            <Card>
              <StatTile size="md" label="Clientes com conta" value={o.customersWithAccount} />
            </Card>
          </div>
        </section>

        {cobranca === null ? null : (
          <section aria-labelledby="vg-cobranca" className="af-overview__section">
            <div className="af-overview__head">
              <h3 id="vg-cobranca" className="af-section__title">
                Cobrança
              </h3>
              <LinkButton href="/cobranca" variant="ghost" size="sm" icon={<ArrowRight size={16} />}>
                Abrir a cobrança
              </LinkButton>
            </div>
            <div className="af-tiles">
              <Card>
                <StatTile size="md" label="A receber no mês" value={cobranca.toReceiveMonthCents} format="brl" />
              </Card>
              <Card>
                <StatTile size="md" label="Recebido no mês" value={cobranca.receivedMonthCents} format="brl" />
              </Card>
              <Card>
                <StatTile size="md" label="Pagaram hoje" value={cobranca.paidToday} />
              </Card>
              <Card>
                <StatTile size="md" label="Mensalidades vencidas" value={cobranca.overdueToday} />
              </Card>
            </div>
          </section>
        )}

        {testes.total === 0 ? null : (
          <section aria-labelledby="vg-testes" className="af-overview__section">
            <h3 id="vg-testes" className="af-section__title">
              Testes grátis
            </h3>
            <p className="af-section__help">Os que acabam nos próximos 7 dias e os que acabaram sem cobrança: fale com o dono e gere o link.</p>
            <Card className="af-listpanel">
              <TestesTable testes={testes.rows} />
              {testes.total > testes.rows.length ? (
                <p className="af-section__help">
                  Mostrando {formatInt(testes.rows.length)} de {formatInt(testes.total)}. Ficaram de fora os que acabaram há mais tempo.
                </p>
              ) : null}
            </Card>
          </section>
        )}

        {o.notifications.failed24h > 0 ? (
          <p className="af-wizard__note" role="note">
            {o.notifications.failed24h === 1 ? '1 aviso falhou' : `${formatInt(o.notifications.failed24h)} avisos falharam`} nas últimas 24 horas.{' '}
            <Link href="/auditoria/sistema">Ver no sistema</Link>
          </p>
        ) : null}

        <section aria-labelledby="vg-quietas" className="af-overview__section">
          <div className="af-overview__head">
            <h3 id="vg-quietas" className="af-section__title">
              Contas sem atividade recente
            </h3>
            <LinkButton href="/contas" variant="ghost" size="sm" icon={<ArrowRight size={16} />}>
              Ver todas as contas
            </LinkButton>
          </div>
          <Card className="af-listpanel">
            {quietas.length === 0 ? (
              <EmptyState title="Todas as contas ativas tiveram atividade" description="Quando uma conta ficar 14 dias sem agendamento, ela aparece aqui, com o nome levando à página dela." />
            ) : (
              <>
                <HorariosNota />
                <QuietTable contas={quietas} />
              </>
            )}
          </Card>
        </section>

        <p className="af-overview__links">
          <Link href="/vitrine" className="af-kpilink__go">
            Vitrine de componentes
          </Link>
        </p>
      </div>
    </ShellPage>
  )
}
