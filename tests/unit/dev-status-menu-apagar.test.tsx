// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StatusMenu } from '@/app/dev/(app)/contas/[id]/StatusMenu'
import type { AcaoConta } from '@/app/dev/(app)/contas/[id]/forms'

const acao = (async (prev) => prev) as AcaoConta
const acoes = { suspender: acao, reativar: acao, arquivar: acao, apagar: acao }

describe('apagar a conta de vez', () => {
  test('só a conta arquivada mostra "Apagar de vez"', () => {
    const { rerender } = render(<StatusMenu name="Pet Feliz" status="ACTIVE" acoes={acoes} />)
    expect(screen.queryByRole('button', { name: 'Apagar de vez' })).toBeNull()
    rerender(<StatusMenu name="Pet Feliz" status="SUSPENDED" acoes={acoes} />)
    expect(screen.queryByRole('button', { name: 'Apagar de vez' })).toBeNull()
    rerender(<StatusMenu name="Pet Feliz" status="ARCHIVED" acoes={acoes} />)
    expect(screen.getByRole('button', { name: 'Apagar de vez' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reativar' })).toBeInTheDocument()
  })

  test('a confirmação explica que apaga tudo, sem volta, e só libera com o nome exato', async () => {
    const enviados: FormData[] = []
    const apagar = (async (prev, fd) => {
      enviados.push(fd)
      return prev
    }) as AcaoConta
    render(<StatusMenu name="Pet Feliz" status="ARCHIVED" acoes={{ ...acoes, apagar }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Apagar de vez' }))
    expect(screen.getByText(/clientes, pets, equipe, agendamentos.*pedidos.*arquivos/)).toBeInTheDocument()
    expect(screen.getByText(/Não tem volta\./)).toBeInTheDocument()
    expect(screen.getByText(/eventos já enviados ao Google Agenda ficam/)).toBeInTheDocument()
    const campo = document.querySelector('input[name="confirmName"]') as HTMLInputElement
    const botao = document.querySelector('button[type="submit"]') as HTMLButtonElement
    fireEvent.change(campo, { target: { value: 'pet feliz' } })
    expect(botao.disabled).toBe(true)
    fireEvent.change(campo, { target: { value: 'Pet Feliz' } })
    expect(botao.disabled).toBe(false)
    fireEvent.click(botao)
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0]?.get('confirmName')).toBe('Pet Feliz')
  })

  test('a recusa do servidor aparece no diálogo', async () => {
    const recusa = (async (prev) => ({ ...prev, ok: false, message: 'A conta ainda tem mensalidade aberta no Asaas.', fields: {} })) as AcaoConta
    render(<StatusMenu name="Pet Feliz" status="ARCHIVED" acoes={{ ...acoes, apagar: recusa }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Apagar de vez' }))
    fireEvent.change(document.querySelector('input[name="confirmName"]') as HTMLInputElement, { target: { value: 'Pet Feliz' } })
    fireEvent.click(document.querySelector('button[type="submit"]') as HTMLButtonElement)
    await waitFor(() => expect(screen.getByText('A conta ainda tem mensalidade aberta no Asaas.')).toBeInTheDocument())
  })
})
