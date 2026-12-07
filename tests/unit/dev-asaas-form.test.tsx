// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { AsaasForms, type AcoesAsaas, type AsaasDados } from '@/app/dev/(app)/sistema/asaas/AsaasForms'
import { DEFAULT_REMINDER_STEPS } from '@/server/domain/platform/billing/reminders'

const acao = (async (prev) => prev) as AcoesAsaas['testar']
const acoes: AcoesAsaas = { testar: acao, conectar: acao, trocar: acao, reativar: acao, desconectar: acao, limpar: acao, padroes: acao, regua: acao }

const BASE: AsaasDados = {
  connected: false,
  environment: 'SANDBOX',
  accountName: null,
  apiKeyLast4: null,
  pixKeyOk: null,
  webhookStatus: 'DISCONNECTED',
  webhookUrl: 'http://app.exemplo.test/webhooks/asaas',
  asaasNotifies: false,
  defaultValueCents: 9900,
  defaultDueDay: 10,
  defaultMethod: 'PIX',
  fineBp: 200,
  interestMonthBp: 100,
  suspensionReviewDays: 10,
  payableWindowDays: 10,
  reminderSteps: DEFAULT_REMINDER_STEPS,
  hasBillingData: false,
  version: 0,
}
const CONECTADO: AsaasDados = { ...BASE, connected: true, accountName: 'Conta Teste', apiKeyLast4: '1234', pixKeyOk: true, webhookStatus: 'ACTIVE', version: 2 }

test('desconectado: testar conexão e ativar, com o campo da chave de senha e vazio', () => {
  const { container } = render(<AsaasForms dados={BASE} acoes={acoes} />)
  expect(screen.getByRole('button', { name: 'Testar conexão' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Ativar' })).toBeInTheDocument()
  const chave = container.querySelector('input[name="apiKey"]') as HTMLInputElement
  expect(chave.type).toBe('password')
  expect(chave.value).toBe('')
  expect(screen.queryByRole('button', { name: 'Desconectar' })).toBeNull()
})

test('conectado: mostra os 4 últimos, não mostra campo de chave até "Trocar chave"', () => {
  const { container } = render(<AsaasForms dados={CONECTADO} acoes={acoes} />)
  expect(screen.getAllByText('…1234').length).toBeGreaterThan(0)
  expect(screen.getByText('Conta Teste')).toBeInTheDocument()
  expect(screen.getByText('Chave PIX ativa')).toBeInTheDocument()
  expect(container.querySelector('input[name="apiKey"]')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Reativar' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Trocar chave' }))
  expect(container.querySelector('input[name="apiKey"]')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Limpar dados de teste' })).toBeInTheDocument()
})

test('conectado em produção: sem "Limpar dados de teste"', () => {
  render(<AsaasForms dados={{ ...CONECTADO, environment: 'PRODUCTION' }} acoes={acoes} />)
  expect(screen.queryByRole('button', { name: 'Limpar dados de teste' })).toBeNull()
})

test('webhook interrompido mostra "Reativar"', () => {
  render(<AsaasForms dados={{ ...CONECTADO, webhookStatus: 'INTERRUPTED' }} acoes={acoes} />)
  expect(screen.getByText('Interrompido')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Reativar' })).toBeInTheDocument()
})

test('a chave PIX tem três textos', () => {
  const { unmount } = render(<AsaasForms dados={{ ...CONECTADO, pixKeyOk: false }} acoes={acoes} />)
  expect(screen.getByText('Sem chave PIX ativa')).toBeInTheDocument()
  unmount()
  render(<AsaasForms dados={{ ...CONECTADO, pixKeyOk: null }} acoes={acoes} />)
  expect(screen.getByText('Não foi possível verificar a chave PIX')).toBeInTheDocument()
})

test('régua: a prévia usa dados de exemplo e variável desconhecida aparece como erro no campo', () => {
  render(<AsaasForms dados={CONECTADO} acoes={acoes} />)
  expect(screen.getAllByText(/Olá, Maria\./).length).toBeGreaterThan(0)
  const campo = document.querySelector('textarea[name="text.PAID"]') as HTMLTextAreaElement
  fireEvent.change(campo, { target: { value: 'Obrigado {xpto}' } })
  expect(screen.getByText('Variável desconhecida: {xpto}.')).toBeInTheDocument()
})

test('padrões: multa e juros em %, dinheiro em reais', () => {
  const { container } = render(<AsaasForms dados={CONECTADO} acoes={acoes} />)
  expect((container.querySelector('input[name="fine"]') as HTMLInputElement).value).toBe('2')
  expect((container.querySelector('input[name="interest"]') as HTMLInputElement).value).toBe('1')
  expect((container.querySelector('input[name="value"]') as HTMLInputElement).value).toBe('99,00')
})
