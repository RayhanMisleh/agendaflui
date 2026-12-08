// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { ClienteForm } from '@/app/app/[slug]/_lib/ClienteForm'
import type { EstadoCliente } from '@/app/app/[slug]/_lib/estado'

const erro = (fields: Record<string, string>, message: string | null = 'Confira os campos informados e tente de novo.'): EstadoCliente => ({
  ok: false,
  message,
  fields,
  values: {},
})

async function enviar(resposta: EstadoCliente, labels?: Record<string, string>): Promise<HTMLElement> {
  const action = vi.fn(async () => resposta)
  render(<ClienteForm action={action} slug="pet-bom" submit="Enviar" {...(labels ? { labels } : {})} />)
  fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  return screen.findByRole('alert')
}

test('o erro de campo aparece com o nome em português, nunca com a chave técnica', async () => {
  const alerta = await enviar(erro({ password: 'Senha incorreta.', postalCode: 'Informe o CEP com 8 dígitos.' }))
  expect(alerta).toHaveTextContent('Senha: Senha incorreta.')
  expect(alerta).toHaveTextContent('CEP: Informe o CEP com 8 dígitos.')
  expect(alerta.textContent).not.toMatch(/password|postalCode/)
})

test('o formulário pode dar o nome do campo do jeito da tela', async () => {
  const alerta = await enviar(erro({ confirm: 'Confirme para excluir.' }), { confirm: 'Digite excluir' })
  expect(alerta).toHaveTextContent('Digite excluir: Confirme para excluir.')
})

test('campo sem nome conhecido mostra só a mensagem, sem a chave', async () => {
  const alerta = await enviar(erro({ 'lines.0.quantity': 'Informe a quantidade.' }, null))
  expect(alerta).toHaveTextContent('Informe a quantidade.')
  expect(alerta.textContent).not.toMatch(/lines/)
})
