import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import type { BillingKpis } from '@/server/domain/platform/billing/queries'
import { Card, StatNumber } from '@/ui/components'

type Kpi = 'toReceive' | 'received' | 'overdue' | 'next7'

const pct = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 })

/** Número que leva à lista de meses filtrada: o cartão inteiro é o link. */
function KpiLink({ kpi, label, value, texto }: { kpi: Kpi; label: string; value: number; texto: string }) {
  return (
    <Link href={`/cobranca?aba=mensalidades&kpi=${kpi}`} className="af-card af-kpilink">
      <StatNumber size="md" label={label} value={value} format="brl" />
      <span className="af-kpilink__go">
        {texto}
        <ArrowRight size={16} aria-hidden="true" />
      </span>
    </Link>
  )
}

/** Os seis números do alto: quatro levam à lista de meses filtrada; MRR e inadimplência são só leitura. */
export function KpiRow({ kpis }: { kpis: BillingKpis }) {
  return (
    <section aria-label="Números da cobrança" className="af-tiles af-tiles--wide">
      <KpiLink kpi="toReceive" label="A receber no mês" value={kpis.toReceiveMonthCents} texto="Ver os meses a receber" />
      <KpiLink kpi="received" label="Recebido no mês" value={kpis.receivedMonthCents} texto="Ver os recebidos" />
      <KpiLink kpi="overdue" label="Vencido" value={kpis.overdueCents} texto="Ver os vencidos" />
      <Card>
        <div className="af-tile">
          <StatNumber size="md" label="MRR" value={kpis.mrrCents} format="brl" />
          <p className="af-tile__trend">Soma das cobranças ativas; a anual vale 1/12.</p>
        </div>
      </Card>
      <Card>
        <div className="af-tile">
          <div role="group" aria-label="Inadimplência" className="af-statnum af-statnum--md">
            <div className="af-statnum__label">Inadimplência</div>
            <div className="af-statnum__value">{kpis.delinquencyPct === null ? 'Sem dado' : `${pct.format(kpis.delinquencyPct)}%`}</div>
          </div>
          <p className="af-tile__trend">Vencido sobre vencido mais recebido no mês.</p>
        </div>
      </Card>
      <KpiLink kpi="next7" label="Próximos 7 dias" value={kpis.next7DaysCents} texto="Ver os próximos 7 dias" />
    </section>
  )
}
