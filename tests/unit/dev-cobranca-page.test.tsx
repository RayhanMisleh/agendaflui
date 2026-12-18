// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { BillingKpis, BillingSituation, PaymentRow } from '@/server/domain/platform/billing/queries'
import { CobrancaTabs } from '@/app/dev/(app)/cobranca/CobrancaTabs'
import { KpiRow } from '@/app/dev/(app)/cobranca/KpiRow'
import { MensalidadesTable } from '@/app/dev/(app)/cobranca/MensalidadesTable'
import { ContasTable } from '@/app/dev/(app)/contas/ContasTable'
import type { ContaLinha } from '@/app/dev/(app)/contas/ContasTable'

const nav = vi.hoisted(() => ({ push: vi.fn(), alerta: null as 'INTERRUPTED' | 'ERROR' | null, falha: false }))
vi.mock('next/navigation', () => ({ usePathname: () => '/cobranca', useRouter: () => ({ push: nav.push }) }))
vi.mock('@/server/auth/guards', () => ({ requirePlatformAdmin: async () => ({ kind: 'platform_admin', adminId: 'a1', name: 'Rayhan' }) }))
vi.mock('@/server/domain/platform/billing/queries', () => ({
  billingAlert: async () => {
    if (nav.falha) throw new Error('banco fora')
    return nav.alerta
  },
}))
vi.mock('@/app/dev/(app)/actions', () => ({ logoutAdmin: async () => undefined }))
vi.mock('@/app/dev/(app)/contas/actions', () => ({ entrarComo: async (prev: unknown) => prev }))

import DevAppLayout from '@/app/dev/(app)/layout'

const kpis: BillingKpis = { toReceiveMonthCents: 150000, receivedMonthCents: 99000, overdueCents: 24000, mrrCents: 500000, delinquencyPct: 19.5, next7DaysCents: 33000 }

beforeEach(() => {
  nav.alerta = null
  nav.falha = false
  vi.restoreAllMocks()
})

describe('números e abas', () => {
  test('mostra os seis números', () => {
    render(<KpiRow kpis={kpis} />)
    for (const nome of ['A receber no mês', 'Recebido no mês', 'Vencido', 'MRR', 'Inadimplência', 'Próximos 7 dias']) expect(screen.getByText(nome)).toBeInTheDocument()
    expect(screen.getByText(/1\.500,00/)).toBeInTheDocument()
    expect(screen.getByText('19,5%')).toBeInTheDocument()
  })

  test('inadimplência sem base aparece como sem dado, e os números clicáveis levam à lista filtrada', () => {
    render(<KpiRow kpis={{ ...kpis, delinquencyPct: null }} />)
    expect(screen.getByText('Sem dado')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Ver os vencidos/ })).toHaveAttribute('href', '/cobranca?aba=mensalidades&kpi=overdue')
    expect(screen.getAllByRole('link')).toHaveLength(4)
  })

  test('as duas abas, com a atual marcada', () => {
    render(<CobrancaTabs aba="planos" />)
    expect(screen.getByRole('link', { name: 'Mensalidades' })).toHaveAttribute('href', '/cobranca')
    expect(screen.getByRole('link', { name: 'Planos' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getAllByRole('link')).toHaveLength(2)
  })
})

describe('Mensalidades', () => {
  const mes: PaymentRow = {
    paymentId: 'p1',
    businessId: 'b1',
    businessName: 'Pet Feliz',
    ownerName: 'Maria',
    month: 'dez/2026',
    valueCents: 9900,
    dueDate: '2026-12-10',
    status: 'OVERDUE',
    paidAt: null,
    method: 'PIX',
  }

  test('uma linha por mês e o clique abre a aba Cobrança da loja', async () => {
    const { default: userEvent } = await import('@testing-library/user-event')
    render(<MensalidadesTable meses={[mes]} vazio={<p>vazio</p>} />)
    expect(screen.getByText('Vencida')).toBeInTheDocument()
    expect(screen.getByText('Em aberto')).toBeInTheDocument()
    expect(screen.queryByText('Último aviso')).toBeNull()
    await userEvent.click(screen.getByText('Pet Feliz'))
    expect(nav.push).toHaveBeenCalledWith('/contas/b1/cobranca')
  })
})

describe('coluna Mensalidade em Contas', () => {
  const conta = (m: BillingSituation | null): ContaLinha => ({ id: 'b1', name: 'Pet Feliz', slug: 'pet-feliz', status: 'ACTIVE', ownerName: 'Maria', unitCount: 0, isFranchise: false, mensalidade: m })

  test.each([
    [{ kind: 'overdue', days: 12 } as const, 'Vencida há 12 dias'],
    [{ kind: 'due_soon', days: 3 } as const, 'Vence em 3 dias'],
    [{ kind: 'ok', days: null } as const, 'Em dia'],
    [{ kind: 'none', days: null } as const, 'Sem cobrança'],
    [null, 'Sem dado'],
  ])('%j vira "%s"', (situacao, texto) => {
    render(<ContasTable contas={[conta(situacao)]} vazio={null} />)
    expect(screen.getByRole('columnheader', { name: 'Mensalidade' })).toBeInTheDocument()
    expect(screen.getByText(texto)).toBeInTheDocument()
  })
})

describe('faixa do Asaas no layout', () => {
  async function desenhar() {
    const el = await DevAppLayout({ children: <p>miolo</p> })
    return render(el)
  }

  test('aparece com o webhook interrompido, com o link para o Asaas', async () => {
    nav.alerta = 'INTERRUPTED'
    await desenhar()
    const faixa = screen.getByText(/O Asaas parou de avisar/).closest('[role="note"]') as HTMLElement
    expect(within(faixa).getByRole('link', { name: 'Abrir o Asaas' })).toHaveAttribute('href', '/configuracoes/asaas')
    expect(screen.getByText('miolo')).toBeInTheDocument()
  })

  test('aparece com erro no webhook', async () => {
    nav.alerta = 'ERROR'
    await desenhar()
    expect(screen.getByText(/webhook do Asaas está com erro/)).toBeInTheDocument()
  })

  test('não aparece com o webhook ativo', async () => {
    await desenhar()
    expect(screen.queryByText(/Asaas/)).toBeNull()
    expect(screen.getByText('miolo')).toBeInTheDocument()
  })

  test('se a consulta falhar, a faixa some, o painel continua e só o nome do erro vai para o log', async () => {
    nav.falha = true
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await desenhar()
    expect(screen.queryByText(/Asaas/)).toBeNull()
    expect(screen.getByText('miolo')).toBeInTheDocument()
    expect(JSON.stringify(log.mock.calls)).toContain('Error')
    expect(JSON.stringify(log.mock.calls)).not.toContain('banco fora')
  })
})
