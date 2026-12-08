// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ToastProvider } from '@/ui/components'
import { AtivarMensalidade } from '@/app/dev/(app)/contas/[id]/cobranca/AtivarMensalidade'
import type { DadosAtivacao } from '@/app/dev/(app)/contas/[id]/cobranca/AtivarMensalidade'
import type { ContextoMensagem } from '@/app/dev/(app)/contas/[id]/cobranca/GerarMensagem'
import { MensalidadeAtiva } from '@/app/dev/(app)/contas/[id]/cobranca/MensalidadeAtiva'
import type { AcoesMensalidade } from '@/app/dev/(app)/contas/[id]/cobranca/MensalidadeAtiva'
import { MesesTable } from '@/app/dev/(app)/contas/[id]/cobranca/MesesTable'
import type { AcoesMes } from '@/app/dev/(app)/contas/[id]/cobranca/MesesTable'
import { StatusMenu } from '@/app/dev/(app)/contas/[id]/StatusMenu'
import { MSG_CONFLITO } from '@/app/dev/(app)/contas/[id]/forms'
import type { AcaoConta } from '@/app/dev/(app)/contas/[id]/forms'
import type { BusinessBilling, BusinessBillingPayment } from '@/server/domain/platform/billing/queries'
import { DEFAULT_REMINDER_STEPS } from '@/server/domain/platform/billing/reminders'

const acao = (async (prev) => prev) as AcaoConta
const acoesMes: AcoesMes = { alterar: acao, receber: acao, desfazer: acao, estornar: acao, cancelar: acao, restaurar: acao, marcar: acao }
const acoesMensalidade: AcoesMensalidade = { alterarValor: acao, cancelar: acao, pausar: acao, marcar: acao }

const ctx: ContextoMensagem = {
  storeName: 'Pet Feliz',
  greetingName: 'Maria',
  phone: '5511987654321',
  link: 'https://app.exemplo.test/pagar/abc',
  today: '2026-12-07',
  steps: DEFAULT_REMINDER_STEPS,
  fineBp: 200,
  interestMonthBp: 100,
}

function mes(o: Partial<BusinessBillingPayment> = {}): BusinessBillingPayment {
  return {
    paymentId: 'p1',
    businessId: 'b1',
    businessName: 'Pet Feliz',
    ownerName: 'Maria',
    month: 'dez/2026',
    valueCents: 9900,
    dueDate: '2026-12-10',
    status: 'PENDING',
    paidAt: null,
    lastReminder: null,
    method: 'PIX',
    netValueCents: null,
    actions: ['edit', 'cash', 'cancel'],
    version: 1,
    upcoming: false,
    ...o,
  }
}

function dados(o: Partial<BusinessBilling> = {}): BusinessBilling {
  return {
    settingsConnected: true,
    subscription: { id: 's1', status: 'ACTIVE', valueCents: 9900, dueDay: 10, method: 'PIX', fineBp: 200, interestMonthBp: 100, remindersPaused: false, version: 1 },
    publicUrl: 'https://app.exemplo.test/pagar/abc',
    situation: { kind: 'due_soon', days: 3 },
    payments: [mes()],
    upcomingReminders: [{ step: 'DUE_TODAY', date: '2026-12-10' }],
    timeline: [{ at: new Date('2026-12-07T15:00:00Z'), label: 'Mensalidade ativada por Admin' }],
    paidWhileSuspended: false,
    alertCancelFailed: false,
    owner: { name: 'Maria Souza', email: 'maria@exemplo.test', phone: '5511987654321' },
    document: '12345678909',
    businessVersion: 3,
    defaults: { valueCents: 14990, dueDay: 10, method: 'PIX_BOLETO' },
    ...o,
  }
}

const ativacao: DadosAtivacao = { businessVersion: 3, document: null, owner: { name: 'Maria Souza', email: 'maria@exemplo.test', phone: null }, defaults: { valueCents: 14990, dueDay: 10, method: 'PIX_BOLETO' }, suggestedDueDate: '2026-12-10' }

const comToast = (ui: React.ReactElement) => render(<ToastProvider>{ui}</ToastProvider>)

describe('sem mensalidade', () => {
  test('mostra o formulário com o valor e a forma padrão e pede o documento que falta', () => {
    const { container } = comToast(<AtivarMensalidade dados={ativacao} acao={acao} />)
    expect((container.querySelector('input[name="value"]') as HTMLInputElement).value).toBe('149,90')
    expect((container.querySelector('select[name="method"]') as HTMLSelectElement).value).toBe('PIX_BOLETO')
    expect((container.querySelector('input[name="dueDate"]') as HTMLInputElement).value).toBe('2026-12-10')
    expect(container.querySelector('input[name="document"]')).not.toBeNull()
    expect((container.querySelector('input[name="version"]') as HTMLInputElement).value).toBe('3')
    expect(screen.getByRole('button', { name: 'Ativar mensalidade' })).toBeInTheDocument()
  })

  test('com documento na conta mostra o documento e não pede de novo', () => {
    const { container } = comToast(<AtivarMensalidade dados={{ ...ativacao, document: '12345678909' }} acao={acao} />)
    expect(container.querySelector('input[name="document"]')).toBeNull()
    expect(screen.getByText(/123\.456\.789-09/)).toBeInTheDocument()
  })

  test('vencimento em fim de semana mostra o aviso de dia útil antes de confirmar', () => {
    const { container } = comToast(<AtivarMensalidade dados={ativacao} acao={acao} />)
    expect(screen.queryByText(/Vencimento ajustado/)).toBeNull()
    fireEvent.change(container.querySelector('input[name="dueDate"]') as HTMLInputElement, { target: { value: '2026-12-12' } })
    expect(screen.getByText('Vencimento ajustado para segunda, 14/12/2026 (dia útil).')).toBeInTheDocument()
  })

  test('o que foi digitado continua no campo depois de um erro', async () => {
    const falha = (async (prev) => ({ ...prev, ok: false, message: 'Informe um CPF ou CNPJ válido.', fields: { document: 'Informe um CPF ou CNPJ válido.' } })) as AcaoConta
    const { container } = comToast(<AtivarMensalidade dados={ativacao} acao={falha} />)
    fireEvent.change(container.querySelector('input[name="document"]') as HTMLInputElement, { target: { value: '12345678909' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ativar mensalidade' }))
    await waitFor(() => expect(screen.getAllByText('Informe um CPF ou CNPJ válido.').length).toBeGreaterThan(0))
    expect((container.querySelector('input[name="document"]') as HTMLInputElement).value).toBe('123.456.789-09')
    expect((container.querySelector('input[name="value"]') as HTMLInputElement).value).toBe('149,90')
  })
})

describe('com mensalidade', () => {
  test('mostra valor, dia, situação, Copiar link e a tabela', () => {
    comToast(
      <>
        <MensalidadeAtiva dados={dados()} ctx={ctx} acoes={acoesMensalidade} />
        <MesesTable payments={dados().payments} acoes={acoesMes} ctx={ctx} />
      </>,
    )
    expect(screen.getByText('R$ 99,00', { selector: 'dd' })).toBeInTheDocument()
    expect(screen.getByText('Todo dia 10')).toBeInTheDocument()
    expect(screen.getByText('Vence em 3 dias')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copiar link' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir página' })).toHaveAttribute('href', 'https://app.exemplo.test/pagar/abc')
    expect(screen.getByRole('button', { name: 'Gerar mensagem' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pausar avisos' })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Meses da mensalidade' })).toBeInTheDocument()
    expect(screen.getByText('10/12/2026: No dia do vencimento')).toBeInTheDocument()
  })

  test('situações em palavras: em dia e vencida há X dias', () => {
    const { unmount } = comToast(<MensalidadeAtiva dados={dados({ situation: { kind: 'overdue', days: 5 } })} ctx={ctx} acoes={acoesMensalidade} />)
    expect(screen.getByText('Vencida há 5 dias')).toBeInTheDocument()
    unmount()
    comToast(<MensalidadeAtiva dados={dados({ situation: { kind: 'ok', days: null } })} ctx={ctx} acoes={acoesMensalidade} />)
    expect(screen.getByText('Em dia')).toBeInTheDocument()
  })

  test('CANCEL_FAILED mostra o alerta e esconde as ações da mensalidade', () => {
    comToast(
      <MensalidadeAtiva
        dados={dados({ alertCancelFailed: true, subscription: { id: 's1', status: 'CANCEL_FAILED', valueCents: 9900, dueDay: 10, method: 'PIX', fineBp: 200, interestMonthBp: 100, remindersPaused: false, version: 2 } })}
        ctx={ctx}
        acoes={acoesMensalidade}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(/não confirmou o cancelamento/)
    expect(screen.queryByRole('button', { name: 'Cancelar mensalidade' })).toBeNull()
  })

  test('pausar com conflito de versão mostra a mensagem em vez de engolir o erro', async () => {
    const conflito = (async (prev) => ({ ...prev, ok: false, message: MSG_CONFLITO })) as AcaoConta
    comToast(<MensalidadeAtiva dados={dados()} ctx={ctx} acoes={{ ...acoesMensalidade, pausar: conflito }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Pausar avisos' }))
    await waitFor(() => expect(screen.getByText(MSG_CONFLITO)).toBeInTheDocument())
  })

  test('avisos pausados oferecem "Retomar avisos"', () => {
    comToast(<MensalidadeAtiva dados={dados({ subscription: { id: 's1', status: 'ACTIVE', valueCents: 9900, dueDay: 10, method: 'PIX', fineBp: 200, interestMonthBp: 100, remindersPaused: true, version: 2 } })} ctx={ctx} acoes={acoesMensalidade} />)
    expect(screen.getByRole('button', { name: 'Retomar avisos' })).toBeInTheDocument()
    expect(screen.getByText('Avisos pausados')).toBeInTheDocument()
  })
})

describe('menu do mês', () => {
  const abrirMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Ações do mês de dez/2026' }))

  test('dinheiro recebido oferece Desfazer e não Estornar', () => {
    comToast(<MesesTable payments={[mes({ status: 'RECEIVED_IN_CASH', actions: ['undoCash'], paidAt: new Date('2026-12-07T15:00:00Z') })]} acoes={acoesMes} ctx={ctx} />)
    abrirMenu()
    expect(screen.getByRole('button', { name: 'Desfazer recebimento em dinheiro' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Estornar' })).toBeNull()
    expect(screen.getByText('07/12/2026')).toBeInTheDocument()
  })

  test('mês pago pelo Asaas oferece Estornar; só as ações que o domínio aceita aparecem', () => {
    comToast(<MesesTable payments={[mes({ status: 'RECEIVED', actions: ['refund'], paidAt: new Date('2026-12-07T15:00:00Z') })]} acoes={acoesMes} ctx={ctx} />)
    abrirMenu()
    expect(screen.getByRole('button', { name: 'Estornar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Receber em dinheiro' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancelar mês' })).toBeNull()
  })

  test('mês cancelado oferece Restaurar e nada de mensagem', () => {
    comToast(<MesesTable payments={[mes({ status: 'CANCELED', actions: ['restore'] })]} acoes={acoesMes} ctx={ctx} />)
    abrirMenu()
    expect(screen.getByRole('button', { name: 'Restaurar mês' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gerar mensagem' })).toBeNull()
  })

  test('mês sem ação nenhuma não mostra o botão de ações', () => {
    comToast(<MesesTable payments={[mes({ status: 'CHARGEBACK', actions: [] })]} acoes={acoesMes} ctx={ctx} />)
    expect(screen.queryByRole('button', { name: /Ações do mês/ })).toBeNull()
  })

  test('estornar pede confirmação e leva o mês e a versão escondidos', () => {
    comToast(<MesesTable payments={[mes({ status: 'RECEIVED', actions: ['refund'], version: 7 })]} acoes={acoesMes} ctx={ctx} />)
    abrirMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Estornar' }))
    expect(screen.getByText(/Estornar o pagamento: dez\/2026/)).toBeInTheDocument()
    expect((document.querySelector('input[name="version"]') as HTMLInputElement).value).toBe('7')
    expect((document.querySelector('input[name="paymentId"]') as HTMLInputElement).value).toBe('p1')
  })

  test('alterar o mês começa com o vencimento e o valor atuais', () => {
    comToast(<MesesTable payments={[mes()]} acoes={acoesMes} ctx={ctx} />)
    abrirMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Alterar vencimento ou valor' }))
    expect((document.querySelector('input[name="dueDate"]') as HTMLInputElement).value).toBe('2026-12-10')
    expect((document.querySelector('input[name="value"]') as HTMLInputElement).value).toBe('99,00')
  })
})

describe('gerar mensagem', () => {
  function abrirMensagem(p = mes(), c = ctx) {
    comToast(<MesesTable payments={[p]} acoes={acoesMes} ctx={c} />)
    abrirMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Gerar mensagem' }))
  }
  const abrirMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Ações do mês de dez/2026' }))

  test('mês em aberto oferece as etapas de tempo; o texto vem preenchido e o WhatsApp abre em nova aba com o telefone já normalizado', () => {
    abrirMensagem()
    const opcoes = Array.from(document.querySelectorAll('select option')).map((o) => o.textContent)
    expect(opcoes).toContain('Lembrete antes do vencimento')
    expect(opcoes).toContain('Último aviso de atraso')
    expect(opcoes).not.toContain('Pagamento recebido')
    expect(screen.getByText(/mensalidade da Pet Feliz \(dez\/2026\), de R\$ 99,00, vence em 10\/12\/2026/)).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'WhatsApp' })
    expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/5511987654321\?text=/)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByRole('button', { name: 'Copiar mensagem' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Marcar como enviado' })).toBeInTheDocument()
  })

  test('mês pago só oferece o agradecimento', () => {
    abrirMensagem(mes({ status: 'RECEIVED', actions: ['refund'] }))
    expect(Array.from(document.querySelectorAll('select option')).map((o) => o.textContent)).toEqual(['Pagamento recebido'])
    expect(screen.getByText(/Recebemos o pagamento de R\$ 99,00/)).toBeInTheDocument()
  })

  test('sem telefone: mostra o motivo, desabilita o WhatsApp e mantém o Copiar', () => {
    abrirMensagem(mes(), { ...ctx, phone: null })
    expect(screen.getByText(/Esta conta não tem telefone cadastrado/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'WhatsApp' })).toBeNull()
    expect(screen.getByRole('button', { name: 'WhatsApp' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Copiar mensagem' })).toBeInTheDocument()
  })

  test('sem link de pagamento: mostra o motivo e o texto traz o aviso de link indisponível', () => {
    abrirMensagem(mes(), { ...ctx, link: null })
    expect(screen.getByText(/ainda não tem link de pagamento/)).toBeInTheDocument()
    expect(screen.getAllByText(/\(link indisponível\)/).length).toBeGreaterThan(0)
  })

  test('mês vencido sugere a etapa de atraso pelos dias e preenche {dias_atraso}', () => {
    abrirMensagem(mes({ dueDate: '2026-12-01', status: 'OVERDUE' }))
    expect((document.querySelector('select') as HTMLSelectElement).value).toBe('OVERDUE_2')
    expect(screen.getByText(/em atraso há 6 dias/)).toBeInTheDocument()
  })

  test('marcar como enviado manda o mês e a etapa, e fecha ao dar certo', async () => {
    const enviados: FormData[] = []
    const marcar: AcaoConta = async (prev, fd) => {
      enviados.push(fd)
      return { ...prev, ok: true, message: 'Aviso marcado como enviado.' }
    }
    comToast(<MesesTable payments={[mes()]} acoes={{ ...acoesMes, marcar }} ctx={ctx} />)
    abrirMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Gerar mensagem' }))
    fireEvent.change(document.querySelector('select') as HTMLSelectElement, { target: { value: 'OVERDUE_1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como enviado' }))
    await waitFor(() => expect(enviados).toHaveLength(1))
    const fd = enviados[0]
    expect(fd?.get('paymentId')).toBe('p1')
    expect(fd?.get('step')).toBe('OVERDUE_1')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Marcar como enviado' })).toBeNull())
  })
})

describe('menu de situação da conta', () => {
  const acoes = { suspender: acao, reativar: acao, arquivar: acao, apagar: acao }

  test('suspender abre o formulário do motivo, com o nome da conta para confirmar', () => {
    render(<StatusMenu name="Pet Feliz" status="ACTIVE" acoes={acoes} />)
    fireEvent.click(screen.getByRole('button', { name: 'Suspender' }))
    const motivo = document.querySelector('select[name="motivoTipo"]') as HTMLSelectElement
    expect(Array.from(motivo.options).map((o) => o.value)).toEqual(['', 'atraso', 'pedido', 'outro'])
    expect(document.querySelector('input[name="motivoTexto"]')).not.toBeNull()
    expect(document.querySelector('input[name="confirmName"]')).not.toBeNull()
  })

  test('o motivo e o detalhe digitados continuam depois de uma falha', async () => {
    const falha = (async (prev) => ({ ...prev, ok: false, message: 'Falhou.', fields: {} })) as AcaoConta
    render(<StatusMenu name="Pet Feliz" status="ACTIVE" acoes={{ ...acoes, suspender: falha }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Suspender' }))
    fireEvent.change(document.querySelector('select[name="motivoTipo"]') as HTMLSelectElement, { target: { value: 'atraso' } })
    fireEvent.change(document.querySelector('input[name="motivoTexto"]') as HTMLInputElement, { target: { value: 'Dois meses' } })
    fireEvent.change(document.querySelector('input[name="confirmName"]') as HTMLInputElement, { target: { value: 'Pet Feliz' } })
    fireEvent.click(document.querySelector('button[type="submit"]') as HTMLButtonElement)
    await waitFor(() => expect(screen.getByText('Falhou.')).toBeInTheDocument())
    expect((document.querySelector('input[name="motivoTexto"]') as HTMLInputElement).value).toBe('Dois meses')
    expect((document.querySelector('select[name="motivoTipo"]') as HTMLSelectElement).value).toBe('atraso')
  })

  test('arquivar avisa do cancelamento da mensalidade no Asaas', () => {
    render(<StatusMenu name="Pet Feliz" status="ACTIVE" acoes={acoes} />)
    fireEvent.click(screen.getByRole('button', { name: 'Arquivar' }))
    expect(screen.getByText(/cancelada no Asaas antes de arquivar; se o Asaas não confirmar, nada muda/)).toBeInTheDocument()
  })
})
