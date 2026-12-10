import { METHOD_LABEL } from '@/server/domain/platform/billing/methods'
import type { PlanView } from '@/server/domain/platform/billing/plans'
import { formatMoney } from '@/ui/format'

type Condicoes = Pick<PlanView, 'valueCents' | 'cycle' | 'method' | 'commitmentMonths'>

/** "R$ 119,00 /mês" ou "R$ 890,00 por ano". */
export const precoDoPlano = (p: Pick<Condicoes, 'valueCents' | 'cycle'>): string => `${formatMoney(p.valueCents)}${p.cycle === 'YEARLY' ? ' por ano' : ' /mês'}`

export const fidelidadeDoPlano = (meses: number): string => (meses === 0 ? 'Sem fidelidade' : `Fidelidade de ${meses} ${meses === 1 ? 'mês' : 'meses'}`)

/** "R$ 119,00 /mês, Cartão ou Pix, Sem fidelidade". */
export const resumoDoPlano = (p: Condicoes): string => `${precoDoPlano(p)}, ${METHOD_LABEL[p.method]}, ${fidelidadeDoPlano(p.commitmentMonths)}`

