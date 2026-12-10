// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ToastProvider } from '@/ui/components'
import { GerarLink } from '@/app/dev/(app)/contas/[id]/cobranca/GerarLink'
import type { DadosLink } from '@/app/dev/(app)/contas/[id]/cobranca/GerarLink'
import { TesteGratis } from '@/app/dev/(app)/contas/[id]/cobranca/TesteGratis'
import { trialView } from '@/server/domain/platform/billing/trial-dates'
import { MensalidadeAtiva, textoDaSituacao } from '@/app/dev/(app)/contas/[id]/cobranca/MensalidadeAtiva'
import type { AcoesMensalidade } from '@/app/dev/(app)/contas/[id]/cobranca/MensalidadeAtiva'
import { MesesTable } from '@/app/dev/(app)/contas/[id]/cobranca/MesesTable'
import type { AcoesMes } from '@/app/dev/(app)/contas/[id]/cobranca/MesesTable'
import { StatusMenu } from '@/app/dev/(app)/contas/[id]/StatusMenu'
import { MSG_CONFLITO } from '@/app/dev/(app)/contas/[id]/forms'
import type { AcaoConta } from '@/app/dev/(app)/contas/[id]/forms'
import type { BusinessBilling, BusinessBillingPayment } from '@/server/domain/platform/billing/queries'
import type { PlanView } from '@/server/domain/platform/billing/plans'

const acao = (async (prev) => prev) as AcaoConta
const acoesMes: AcoesMes = { alterar: acao, receber: acao, desfazer: acao, estornar: acao, cancelar: acao, restaurar: acao }
const acoesMensalidade: AcoesMensalidade = { alterarValor: acao, cancelar: acao }
const HOJE = '2026-12-07'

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
    subscription: { id: 's1', status: 'ACTIVE', valueCents: 9900, dueDay: 10, method: 'PIX', fineBp: 200, interestMonthBp: 100, cycle: 'MONTHLY', planName: 'Mensal', commitmentMonths: 0, commitmentUntil: null, commitmentActive: false, nextDueDate: '2026-12-10', version: 1 },
    publicUrl: 'https://app.exemplo.test/pagar/abc',
    situation: { kind: 'due_soon', days: 3 },
    payments: [mes()],
    timeline: [{ at: new Date('2026-12-07T15:00:00Z'), label: 'Mensalidade ativada por Admin' }],
    paidWhileSuspended: false,
    alertCancelFailed: false,
    owner: { name: 'Maria Souza', email: 'maria@exemplo.test', phone: '5511987654321' },
    document: '12345678909',
    businessVersion: 3,
    attachedPlanId: 'pl1',
    trial: null,
    ...o,
  }
}

const plano = (o: Partial<PlanView> = {}): PlanView => ({ id: 'pl1', name: 'Mensal', description: null, valueCents: 11900, cycle: 'MONTHLY', method: 'PIX_CARD', commitmentMonths: 0, active: true, displayOrder: 1, version: 1, accounts: 0, ...o })
const ligacao: DadosLink = { businessVersion: 3, document: null, owner: { name: 'Maria Souza', email: 'maria@exemplo.test', phone: null }, plans: [plano(), plano({ id: 'pl2', name: 'Anual à vista', valueCents: 89000, cycle: 'YEARLY', commitmentMonths: 12 })], attachedPlanId: 'pl1', suggestedDueDate: '2026-12-10', trialEndsOn: null }

const comToast = (ui: React.ReactElement) => render(<ToastProvider>{ui}</ToastProvider>)

describe('sem cobrança', () => {
  test('sem plano anexado só oferece escolher o plano', () => {
    const { container } = comToast(<GerarLink dados={{ ...ligacao, attachedPlanId: null }} anexar={acao} ativar={acao} />)
    expect(screen.getByRole('radio', { name: /Definir depois/ })).toBeInTheDocument()
    expect(screen.getByText(/Escolha um plano para gerar o link/)).toBeInTheDocument()
    expect(container.querySelector('input[name="dueDate"]')).toBeNull()
  })

  test('com plano mostra os cartões, o valor do plano e pede o documento que falta', () => {
    const { container } = comToast(<GerarLink dados={ligacao} anexar={acao} ativar={acao} />)
    expect(screen.getByRole('radio', { name: /Anual à vista/ })).toBeInTheDocument()
    expect((container.querySelector('input[name="value"]') as HTMLInputElement).value).toBe('119,00')
    expect((container.querySelector('input[name="dueDate"]') as HTMLInputElement).value).toBe('2026-12-10')
    expect(container.querySelector('input[name="document"]')).not.toBeNull()
    expect((container.querySelector('input[name="planId"][type="hidden"]') as HTMLInputElement).value).toBe('pl1')
    expect(screen.getByRole('button', { name: 'Gerar link de cobrança' })).toBeInTheDocument()
  })

  test('o link usa o plano marcado, salvo ou não, e a tela diz qual é', () => {
    const { container } = comToast(<GerarLink dados={ligacao} anexar={acao} ativar={acao} />)
    fireEvent.click(screen.getByRole('radio', { name: /Anual à vista/ }))
    expect((container.querySelector('input[name="planId"][type="hidden"]') as HTMLInputElement).value).toBe('pl2')
    expect((container.querySelector('input[name="planVersion"]') as HTMLInputElement).value).toBe('1')
    expect((container.querySelector('input[name="value"]') as HTMLInputElement).value).toBe('890,00')
    expect(screen.getByTestId('plano-do-link').textContent).toMatch(/Anual à vista.*R\$ 890,00 por ano.*Fidelidade de 12 meses/)
  })

  test('plano desativado: troca o formulário por um aviso', () => {
    const dadosOff = { ...ligacao, plans: [plano({ active: false }), ...ligacao.plans.slice(1)] }
    const { container } = comToast(<GerarLink dados={dadosOff} anexar={acao} ativar={acao} />)
    expect(screen.getByText('Este plano está desativado. Escolha outro para gerar o link.')).toBeInTheDocument()
    expect(container.querySelector('input[name="dueDate"]')).toBeNull()
  })

  test('com documento na conta mostra o documento e não pede de novo', () => {
    const { container } = comToast(<GerarLink dados={{ ...ligacao, document: '12345678909' }} anexar={acao} ativar={acao} />)
    expect(container.querySelector('input[name="document"]')).toBeNull()
    expect(screen.getByText(/123\.456\.789-09/)).toBeInTheDocument()
  })

  test('vencimento em fim de semana mostra o aviso de dia útil antes de confirmar', () => {
    const { container } = comToast(<GerarLink dados={ligacao} anexar={acao} ativar={acao} />)
    expect(screen.queryByText(/Vencimento ajustado/)).toBeNull()
    fireEvent.change(container.querySelector('input[name="dueDate"]') as HTMLInputElement, { target: { value: '2026-12-12' } })
    expect(screen.getByText('Vencimento ajustado para segunda, 14/12/2026 (dia útil).')).toBeInTheDocument()
  })

  test('o que foi digitado continua no campo depois de um erro', async () => {
    const falha = (async (prev) => ({ ...prev, ok: false, message: 'Informe um CPF ou CNPJ válido.', fields: { document: 'Informe um CPF ou CNPJ válido.' } })) as AcaoConta
    const { container } = comToast(<GerarLink dados={ligacao} anexar={acao} ativar={falha} />)
    fireEvent.change(container.querySelector('input[name="document"]') as HTMLInputElement, { target: { value: '12345678909' } })
    fireEvent.click(screen.getByRole('button', { name: 'Gerar link de cobrança' }))
    await waitFor(() => expect(screen.getAllByText('Informe um CPF ou CNPJ válido.').length).toBeGreaterThan(0))
    expect((container.querySelector('input[name="document"]') as HTMLInputElement).value).toBe('123.456.789-09')
    expect((container.querySelector('input[name="value"]') as HTMLInputElement).value).toBe('119,00')
  })
})

describe('teste grátis', () => {
  const base = { businessVersion: 3, comCobranca: false, primeiroVencimento: null, hoje: HOJE }

  test('em teste: quantos dias faltam, as datas, estender a partir do fim e encerrar', () => {
    comToast(<TesteGratis acao={acao} dados={{ ...base, trial: trialView('2026-12-14', HOJE) }} />)
    expect(screen.getByText('Em teste, faltam 7 dias')).toBeInTheDocument()
    expect(screen.getByText('13/12/2026')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Encerrar teste' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Estender ou mudar' }))
    expect(screen.getByRole('radio', { name: /Mais 1 mês.*13\/01\/2027/ })).toBeChecked()
  })

  test('acabou, sem teste e com cobrança gerada', () => {
    const { unmount } = comToast(<TesteGratis acao={acao} dados={{ ...base, trial: trialView('2026-12-01', HOJE) }} />)
    expect(screen.getByText(/falta gerar a cobrança/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dar mais tempo' })).toBeInTheDocument()
    unmount()
    const sem = comToast(<TesteGratis acao={acao} dados={{ ...base, trial: null }} />)
    expect(screen.getByRole('button', { name: 'Dar teste grátis' })).toBeInTheDocument()
    sem.unmount()
    comToast(<TesteGratis acao={acao} dados={{ ...base, comCobranca: true, primeiroVencimento: '2026-12-14', trial: trialView('2026-12-14', HOJE) }} />)
    expect(screen.getByText(/já foi gerado, com vencimento em 14\/12\/2026/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('o vencimento diz a partir de quando e não fala de dia útil para data dentro do teste', () => {
    const { container } = comToast(<GerarLink dados={{ ...ligacao, suggestedDueDate: '2027-01-11', trialEndsOn: '2027-01-11' }} anexar={acao} ativar={acao} />)
    const campo = container.querySelector('input[name="dueDate"]') as HTMLInputElement
    expect(campo).toHaveAttribute('min', '2027-01-11')
    expect(screen.getByText(/A partir de 11\/01\/2027/)).toBeInTheDocument()
    fireEvent.change(campo, { target: { value: '2026-12-12' } })
    expect(screen.queryByText(/Vencimento ajustado/)).toBeNull()
  })

  test('situação em palavras', () => {
    expect(textoDaSituacao({ kind: 'trial', days: 3, lastFreeDay: '2027-01-09' })).toBe('Em teste até 09/01')
    expect(textoDaSituacao({ kind: 'trial_ended', days: null, lastFreeDay: '2027-01-09' })).toBe('Teste acabou')
  })
})

describe('com cobrança', () => {
  test('mostra plano, valor, forma, situação, Copiar link e a tabela', () => {
    comToast(
      <>
        <MensalidadeAtiva dados={dados()} acoes={acoesMensalidade} />
        <MesesTable payments={dados().payments} acoes={acoesMes} hoje={HOJE} />
      </>,
    )
    expect(screen.getByText('Mensal', { selector: 'dd' })).toBeInTheDocument()
    expect(screen.getByText('R$ 99,00 /mês', { selector: 'dd' })).toBeInTheDocument()
    expect(screen.getByText('Vence em 3 dias')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copiar link' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir página' })).toHaveAttribute('href', 'https://app.exemplo.test/pagar/abc')
    expect(screen.getByRole('table', { name: 'Meses da cobrança' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /avisos|mensagem/i })).toBeNull()
  })

  test('a tabela de meses vem antes da linha do tempo, que recolhe o que passa de 8 linhas', () => {
    const linhas = Array.from({ length: 12 }, (_, i) => ({ at: new Date(Date.UTC(2026, 11, 7, 15, 0, 0) - i * 60_000), label: `Evento ${i}` }))
    comToast(<MensalidadeAtiva dados={dados({ timeline: linhas })} acoes={acoesMensalidade} meses={<MesesTable payments={dados().payments} acoes={acoesMes} hoje={HOJE} />} />)
    const tabela = screen.getByRole('table', { name: 'Meses da cobrança' })
    const titulo = screen.getByRole('heading', { name: 'Linha do tempo' })
    expect(tabela.compareDocumentPosition(titulo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('Ver as 4 mais antigas')).toBeInTheDocument()
  })

  test('cobrança antiga, sem plano, aparece como tal e anual mostra "por ano"', () => {
    const { unmount } = comToast(<MensalidadeAtiva dados={dados({ subscription: { ...dados().subscription!, planName: null } })} acoes={acoesMensalidade} />)
    expect(screen.getByText('Sem plano (cobrança antiga)')).toBeInTheDocument()
    unmount()
    comToast(<MensalidadeAtiva dados={dados({ subscription: { ...dados().subscription!, cycle: 'YEARLY' } })} acoes={acoesMensalidade} />)
    expect(screen.getByText('R$ 99,00 por ano', { selector: 'dd' })).toBeInTheDocument()
  })

  test('fidelidade em vigor aparece e o cancelamento avisa dela', () => {
    comToast(<MensalidadeAtiva dados={dados({ subscription: { ...dados().subscription!, commitmentMonths: 12, commitmentUntil: '2027-12-10', commitmentActive: true } })} acoes={acoesMensalidade} />)
    expect(screen.getByText('Até 10/12/2027')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar cobrança' }))
    expect(screen.getByText(/fidelidade até 10\/12\/2027/)).toBeInTheDocument()
  })

  test('situações em palavras: em dia e vencida há X dias', () => {
    const { unmount } = comToast(<MensalidadeAtiva dados={dados({ situation: { kind: 'overdue', days: 5 } })} acoes={acoesMensalidade} />)
    expect(screen.getByText('Vencida há 5 dias')).toBeInTheDocument()
    unmount()
    comToast(<MensalidadeAtiva dados={dados({ situation: { kind: 'ok', days: null } })} acoes={acoesMensalidade} />)
    expect(screen.getByText('Em dia')).toBeInTheDocument()
  })

  test('CANCEL_FAILED mostra o alerta e esconde as ações da cobrança', () => {
    comToast(<MensalidadeAtiva dados={dados({ alertCancelFailed: true, subscription: { ...dados().subscription!, status: 'CANCEL_FAILED' } })} acoes={acoesMensalidade} />)
    expect(screen.getByRole('alert')).toHaveTextContent(/não confirmou o cancelamento/)
    expect(screen.queryByRole('button', { name: 'Cancelar cobrança' })).toBeNull()
  })

  test('cancelar com conflito de versão mostra a mensagem em vez de engolir o erro', async () => {
    const conflito = (async (prev) => ({ ...prev, ok: false, message: MSG_CONFLITO })) as AcaoConta
    comToast(<MensalidadeAtiva dados={dados()} acoes={{ ...acoesMensalidade, cancelar: conflito }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar cobrança' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar cobrança' }).at(-1) as HTMLElement)
    await waitFor(() => expect(screen.getByText(MSG_CONFLITO)).toBeInTheDocument())
  })
})

describe('menu do mês', () => {
  const abrirMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Ações do mês de dez/2026' }))

  test('dinheiro recebido oferece Desfazer e não Estornar', () => {
    comToast(<MesesTable payments={[mes({ status: 'RECEIVED_IN_CASH', actions: ['undoCash'], paidAt: new Date('2026-12-07T15:00:00Z') })]} acoes={acoesMes} hoje={HOJE} />)
    abrirMenu()
    expect(screen.getByRole('button', { name: 'Desfazer recebimento em dinheiro' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Estornar' })).toBeNull()
    expect(screen.getByText('07/12/2026')).toBeInTheDocument()
  })

  test('mês pago pelo Asaas oferece Estornar; só as ações que o domínio aceita aparecem', () => {
    comToast(<MesesTable payments={[mes({ status: 'RECEIVED', actions: ['refund'], paidAt: new Date('2026-12-07T15:00:00Z') })]} acoes={acoesMes} hoje={HOJE} />)
    abrirMenu()
    expect(screen.getByRole('button', { name: 'Estornar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Receber em dinheiro' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancelar mês' })).toBeNull()
  })

  test('mês cancelado oferece Restaurar ', () => {
    comToast(<MesesTable payments={[mes({ status: 'CANCELED', actions: ['restore'] })]} acoes={acoesMes} hoje={HOJE} />)
    abrirMenu()
    expect(screen.getByRole('button', { name: 'Restaurar mês' })).toBeInTheDocument()
  })

  test('mês sem ação nenhuma não mostra o botão de ações', () => {
    comToast(<MesesTable payments={[mes({ status: 'CHARGEBACK', actions: [] })]} acoes={acoesMes} hoje={HOJE} />)
    expect(screen.queryByRole('button', { name: /Ações do mês/ })).toBeNull()
  })

  test('estornar pede confirmação e leva o mês e a versão escondidos', () => {
    comToast(<MesesTable payments={[mes({ status: 'RECEIVED', actions: ['refund'], version: 7 })]} acoes={acoesMes} hoje={HOJE} />)
    abrirMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Estornar' }))
    expect(screen.getByText(/Estornar o pagamento: dez\/2026/)).toBeInTheDocument()
    expect((document.querySelector('input[name="version"]') as HTMLInputElement).value).toBe('7')
    expect((document.querySelector('input[name="paymentId"]') as HTMLInputElement).value).toBe('p1')
  })

  test('alterar o mês começa com o vencimento e o valor atuais', () => {
    comToast(<MesesTable payments={[mes()]} acoes={acoesMes} hoje={HOJE} />)
    abrirMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Alterar vencimento ou valor' }))
    expect((document.querySelector('input[name="dueDate"]') as HTMLInputElement).value).toBe('2026-12-10')
    expect((document.querySelector('input[name="value"]') as HTMLInputElement).value).toBe('99,00')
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
