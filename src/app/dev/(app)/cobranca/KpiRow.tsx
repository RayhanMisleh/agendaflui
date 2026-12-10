import { ArrowRight } from 'lucide-react'
import type { BillingKpis } from '@/server/domain/platform/billing/queries'
import { Card, LinkButton, StatTile } from '@/ui/components'

type Kpi = 'toReceive' | 'received' | 'overdue' | 'next7'

const pct = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 })

function VerMeses({ kpi, texto }: { kpi: Kpi; texto: string }) {
  return (
    <LinkButton href={`/cobranca?aba=mensalidades&kpi=${kpi}`} size="sm" variant="ghost" icon={<ArrowRight size={16} />}>
      {texto}
    </LinkButton>
  )
}

/** Os seis números do alto: quatro levam à lista de meses filtrada; MRR e inadimplência são só leitura. */
export function KpiRow({ kpis }: { kpis: BillingKpis }) {
  return (
    <section aria-label="Números da cobrança" className="af-tiles">
      <Card>
        <StatTile label="A receber no mês" value={kpis.toReceiveMonthCents} format="brl" size="md">
          <VerMeses kpi="toReceive" texto="Ver os meses a receber" />
        </StatTile>
      </Card>
      <Card>
        <StatTile label="Recebido no mês" value={kpis.receivedMonthCents} format="brl" size="md">
          <VerMeses kpi="received" texto="Ver os recebidos" />
        </StatTile>
      </Card>
      <Card>
        <StatTile label="Vencido" value={kpis.overdueCents} format="brl" size="md">
          <VerMeses kpi="overdue" texto="Ver os vencidos" />
        </StatTile>
      </Card>
      <Card>
        <StatTile label="MRR" value={kpis.mrrCents} format="brl" size="md">
          <p className="af-tile__note">Soma das cobranças ativas; a anual vale 1/12.</p>
        </StatTile>
      </Card>
      <Card>
        <div className="af-stat">
          <div role="group" aria-label="Inadimplência" className="af-statnum af-statnum--md">
            <div className="af-statnum__label">Inadimplência</div>
            <div className="af-statnum__value">{kpis.delinquencyPct === null ? 'Sem dado' : `${pct.format(kpis.delinquencyPct)}%`}</div>
          </div>
          <p className="af-tile__note">Vencido sobre vencido mais recebido no mês.</p>
        </div>
      </Card>
      <Card>
        <StatTile label="Próximos 7 dias" value={kpis.next7DaysCents} format="brl" size="md">
          <VerMeses kpi="next7" texto="Ver os próximos 7 dias" />
        </StatTile>
      </Card>
    </section>
  )
}
