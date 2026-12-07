// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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
  expect(screen.getAllByText(/…1234/)).toHaveLength(1)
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

test('conectado: a linha "Chave de API …1234" não se repete', () => {
  render(<AsaasForms dados={CONECTADO} acoes={acoes} />)
  expect(screen.getAllByText(/…1234/)).toHaveLength(1)
})

test('padrões: o aviso do Asaas desligado não manda o campo "ligado"', () => {
  const { container } = render(<AsaasForms dados={{ ...BASE, asaasNotifies: false }} acoes={acoes} />)
  expect(container.querySelector('input[name="asaasNotifies"]')).toBeNull()
  const { container: c2 } = render(<AsaasForms dados={{ ...BASE, asaasNotifies: true }} acoes={acoes} />)
  expect((c2.querySelector('input[name="asaasNotifies"]') as HTMLInputElement).value).toBe('on')
})

test('limpar dados de teste: ao dar certo, o diálogo fecha', async () => {
  const ok = (async (prev) => ({ ...prev, ok: true, message: 'Dados de teste apagados.' })) as AcoesAsaas['limpar']
  render(<AsaasForms dados={CONECTADO} acoes={{ ...acoes, limpar: ok }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Limpar dados de teste' }))
  fireEvent.change(screen.getByLabelText(/Digite sandbox/), { target: { value: 'sandbox' } })
  const botoes = screen.getAllByRole('button', { name: 'Limpar dados de teste' })
  fireEvent.click(botoes.at(-1) as HTMLElement)
  await waitFor(() => expect(screen.queryByLabelText(/Digite sandbox/)).toBeNull())
})

test('trocar chave: a chave digitada continua no campo depois de um erro', async () => {
  const falha = (async (prev) => ({ ...prev, ok: false, message: 'Chave recusada.' })) as AcoesAsaas['trocar']
  const { container } = render(<AsaasForms dados={CONECTADO} acoes={{ ...acoes, trocar: falha }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Trocar chave' }))
  const campo = container.querySelector('input[name="apiKey"]') as HTMLInputElement
  fireEvent.change(campo, { target: { value: 'abc' } })
  fireEvent.click(screen.getByRole('button', { name: 'Salvar a nova chave' }))
  await waitFor(() => expect(screen.getByText('Chave recusada.')).toBeInTheDocument())
  expect((container.querySelector('input[name="apiKey"]') as HTMLInputElement).value).toBe('abc')
})

test('testar conexão: o resultado some quando a chave ou o ambiente mudam', async () => {
  const testar = (async (prev) => ({ ...prev, ok: true, message: 'Conexão confirmada.', values: { ...prev.values, testAccount: 'Loja X', testPix: 'ok' } })) as AcoesAsaas['testar']
  const { container } = render(<AsaasForms dados={BASE} acoes={{ ...acoes, testar }} />)
  const chave = container.querySelector('input[name="apiKey"]') as HTMLInputElement
  fireEvent.change(chave, { target: { value: 'abc' } })
  fireEvent.click(screen.getByRole('button', { name: 'Testar conexão' }))
  await waitFor(() => expect(screen.getByText(/Conta: Loja X/)).toBeInTheDocument())
  fireEvent.change(chave, { target: { value: 'abcd' } })
  expect(screen.queryByText(/Conta: Loja X/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Testar conexão' }))
  await waitFor(() => expect(screen.getByText(/Conta: Loja X/)).toBeInTheDocument())
  fireEvent.change(container.querySelector('select[name="environment"]') as HTMLSelectElement, { target: { value: 'PRODUCTION' } })
  expect(screen.queryByText(/Conta: Loja X/)).toBeNull()
})
