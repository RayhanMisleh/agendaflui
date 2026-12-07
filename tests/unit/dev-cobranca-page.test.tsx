// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { BillingKpis, BillingSituation, PaymentRow, QueueRow, SuspensionReview } from '@/server/domain/platform/billing/queries'
import { AvaliarSuspensao } from '@/app/dev/(app)/cobranca/AvaliarSuspensao'
import { CobrancaTabs } from '@/app/dev/(app)/cobranca/CobrancaTabs'
import { KpiRow } from '@/app/dev/(app)/cobranca/KpiRow'
import { MensalidadesTable } from '@/app/dev/(app)/cobranca/MensalidadesTable'
import { ParaCobrarHoje } from '@/app/dev/(app)/cobranca/ParaCobrarHoje'
import { ContasTable } from '@/app/dev/(app)/contas/ContasTable'
import type { ContaLinha } from '@/app/dev/(app)/contas/ContasTable'
import type { AcaoConta } from '@/app/dev/(app)/contas/[id]/forms'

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

const acao = vi.fn(async (prev) => prev) as unknown as AcaoConta & ReturnType<typeof vi.fn>

const kpis: BillingKpis = { toReceiveMonthCents: 150000, receivedMonthCents: 99000, overdueCents: 24000, mrrCents: 500000, delinquencyPct: 19.5, next7DaysCents: 33000 }

function linha(o: Partial<QueueRow> = {}): QueueRow {
  return {
    paymentId: 'p1',
    businessId: 'b1',
    businessName: 'Pet Feliz',
    ownerFirstName: 'Maria',
    phone: '5511987654321',
    whatsappUrl: 'https://wa.me/5511987654321?text=Ol%C3%A1',
    whatsappDisabledReason: null,
    month: 'dez/2026',
    valueCents: 9900,
    dueDate: '2026-12-10',
    daysOverdue: 0,
    step: 'BEFORE',
    message: 'Olá, Maria.',
    ...o,
  }
}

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
    expect(screen.getByRole('link', { name: 'Ver os vencidos' })).toHaveAttribute('href', '/cobranca?aba=mensalidades&kpi=overdue')
    expect(screen.getAllByRole('link')).toHaveLength(4)
  })

  test('as três abas, com a contagem das filas e a atual marcada', () => {
    render(<CobrancaTabs aba="mensalidades" hoje={5} suspensao={2} />)
    expect(screen.getByRole('link', { name: 'Para cobrar hoje (5)' })).toHaveAttribute('href', '/cobranca')
    expect(screen.getByRole('link', { name: 'Avaliar suspensão (2)' })).toHaveAttribute('href', '/cobranca?aba=suspensao')
    expect(screen.getByRole('link', { name: 'Mensalidades' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getAllByRole('link')).toHaveLength(3)
  })
})

describe('Para cobrar hoje', () => {
  test('copiar mensagem, WhatsApp com o endereço pronto, marcar e pular', () => {
    render(<ParaCobrarHoje fila={[linha()]} acao={acao} />)
    expect(screen.getByRole('button', { name: 'Copiar mensagem' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', 'https://wa.me/5511987654321?text=Ol%C3%A1')
    expect(screen.getByRole('button', { name: /Marcar como enviado/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Pular/ })).toBeInTheDocument()
    expect(screen.getByText('Lembrete antes do vencimento')).toBeInTheDocument()
    expect(screen.getByText('10/12/2026')).toBeInTheDocument()
  })

  test('sem WhatsApp, o botão fica desabilitado com o motivo e copiar segue funcionando', () => {
    render(<ParaCobrarHoje fila={[linha({ whatsappUrl: null, whatsappDisabledReason: 'Esta conta não tem telefone cadastrado.', phone: null })]} acao={acao} />)
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'WhatsApp' })).toBeDisabled()
    expect(screen.getByText('Esta conta não tem telefone cadastrado.')).toBeInTheDocument()
    expect(screen.getByText('Sem telefone')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copiar mensagem' })).toBeEnabled()
  })

  test('cada botão manda o mês, a etapa e a situação; o erro da ação aparece na linha', async () => {
    const recusa = vi.fn<AcaoConta>(async (prev) => ({ ...prev, ok: false, message: 'Esta etapa só vale para uma mensalidade em aberto.' }))
    const { default: userEvent } = await import('@testing-library/user-event')
    render(<ParaCobrarHoje fila={[linha({ daysOverdue: 12, step: 'OVERDUE_3' })]} acao={recusa} />)
    expect(screen.getByText('Vencida há 12 dias')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Pular/ }))
    const fd = recusa.mock.calls[0]?.[1]
    if (fd === undefined) throw new Error('a ação não rodou')
    expect([fd.get('paymentId'), fd.get('step'), fd.get('status')]).toEqual(['p1', 'OVERDUE_3', 'SKIPPED'])
    expect(await screen.findByRole('alert')).toHaveTextContent('Esta etapa só vale para uma mensalidade em aberto.')
  })

  test('fila vazia mostra o estado vazio', () => {
    render(<ParaCobrarHoje fila={[]} acao={acao} />)
    expect(screen.getByText('Nada para cobrar hoje')).toBeInTheDocument()
  })
})

describe('Mensalidades e Avaliar suspensão', () => {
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
    lastReminder: null,
    method: 'PIX',
  }

  test('uma linha por mês e o clique abre a aba Cobrança da loja', async () => {
    const { default: userEvent } = await import('@testing-library/user-event')
    render(<MensalidadesTable meses={[mes]} vazio={<p>vazio</p>} />)
    expect(screen.getByText('Vencida')).toBeInTheDocument()
    expect(screen.getByText('Em aberto')).toBeInTheDocument()
    expect(screen.getByText('Nenhum')).toBeInTheDocument()
    await userEvent.click(screen.getByText('Pet Feliz'))
    expect(nav.push).toHaveBeenCalledWith('/contas/b1/cobranca')
  })

  test('mostra as lojas em atraso e as suspensas que pagaram', () => {
    const revisao: SuspensionReview = {
      overdue: [{ businessId: 'b1', businessName: 'Pet Feliz', overdueCents: 9900, daysOverdue: 12, lastReminder: { step: 'OVERDUE_3', at: new Date('2026-12-05T15:00:00Z') } }],
      paidSuspended: [{ businessId: 'b2', businessName: 'Banho e Cia' }],
    }
    render(<AvaliarSuspensao revisao={revisao} dias={10} />)
    expect(screen.getByText('Pet Feliz')).toBeInTheDocument()
    expect(screen.getByText(/Último aviso de atraso, 05\/12\/2026/)).toBeInTheDocument()
    expect(screen.getByText('Pagou, pode reativar')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir a conta' })).toHaveAttribute('href', '/contas/b2')
  })

  test('sem nada para avaliar, mostra o estado vazio', () => {
    render(<AvaliarSuspensao revisao={{ overdue: [], paidSuspended: [] }} dias={10} />)
    expect(screen.getByText('Nenhuma loja para avaliar')).toBeInTheDocument()
  })
})

describe('coluna Mensalidade em Contas', () => {
  const conta = (m: BillingSituation | null): ContaLinha => ({ id: 'b1', name: 'Pet Feliz', slug: 'pet-feliz', status: 'ACTIVE', ownerName: 'Maria', mensalidade: m })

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
    expect(within(faixa).getByRole('link', { name: 'Abrir o Asaas' })).toHaveAttribute('href', '/sistema/asaas')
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
