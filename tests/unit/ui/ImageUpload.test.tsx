// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToString } from 'react-dom/server'
import { ImageUpload } from '@/ui/components'

const criar = vi.fn()
const revogar = vi.fn()
const enviar = vi.fn()
beforeEach(() => {
  criar.mockReset().mockImplementation(() => `blob:previa-${criar.mock.calls.length}`)
  revogar.mockReset()
  enviar.mockReset()
  Object.assign(URL, { createObjectURL: criar, revokeObjectURL: revogar })
  HTMLFormElement.prototype.requestSubmit = enviar
})

const foto = (nome: string, type = 'image/png', bytes = 1) => new File([new Uint8Array(bytes)], nome, { type })
const campo = (nome = 'Foto de Ana') => screen.getByLabelText<HTMLInputElement>(nome)
const imagem = (c: HTMLElement) => c.querySelector('.af-up__img')?.getAttribute('src')

test('escolher mostra a prévia, envia sozinho e diz "Enviando…"; sair da tela revoga a prévia', async () => {
  const { container, unmount } = render(<ImageUpload variant="round" action="/foto" label="Foto de Ana" name="Ana" src={null} />)
  expect(container.querySelector('form')).toHaveAttribute('enctype', 'multipart/form-data')
  await userEvent.upload(campo(), foto('a.png'))
  expect(imagem(container)).toBe('blob:previa-1')
  expect(enviar).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('status')).toHaveTextContent('Enviando…')
  expect(campo().files).toHaveLength(1)
  unmount()
  expect(revogar).toHaveBeenCalledWith('blob:previa-1')
})

test('arquivo de outro tipo ou acima de 8 MB avisa na hora, não envia e mantém a imagem atual', async () => {
  const { container } = render(<ImageUpload variant="logo" action="/logo" label="Logo" src="/arquivos/logo.webp" />)
  fireEvent.change(campo('Logo'), { target: { files: [foto('a.pdf', 'application/pdf')] } })
  expect(screen.getByRole('alert')).toHaveTextContent('Este arquivo não serve')
  fireEvent.change(campo('Logo'), { target: { files: [foto('g.png', 'image/png', 8 * 1024 * 1024 + 1)] } })
  expect(screen.getByRole('alert')).toHaveTextContent('A imagem passa de 8 MB')
  expect(enviar).not.toHaveBeenCalled()
  expect(imagem(container)).toBe('/arquivos/logo.webp')
})

test('com imagem há Trocar e Remover (intent=remove); sem imagem, nenhum dos dois', () => {
  const { rerender } = render(<ImageUpload variant="logo" action="/logo" label="Logo" src="/arquivos/logo.webp" notice={{ texto: 'Logo atualizada.', ok: true }} />)
  const remover = screen.getByRole('button', { name: 'Remover logo: Logo' })
  expect([remover.getAttribute('name'), remover.getAttribute('value')]).toEqual(['intent', 'remove'])
  expect(screen.getByText('Trocar logo')).toBeInTheDocument()
  expect(screen.getByText('Logo atualizada.')).toHaveAttribute('role', 'status')
  rerender(<ImageUpload variant="logo" action="/logo" label="Logo" src={null} />)
  expect(screen.queryByRole('button', { name: /Remover/ })).toBeNull()
  expect(screen.queryByText('Trocar logo')).toBeNull()
  expect(screen.getByText('Escolher logo')).toBeInTheDocument()
})

test('a âncora vai no endereço do envio e os campos a mais, no formulário', () => {
  const { container } = render(<ImageUpload variant="wide" action="/x" anchor="imagens" label="Nova" src={null} fields={{ destino: '/conta' }} />)
  expect(container.querySelector('form')).toHaveAttribute('action', '/x#imagens')
  expect(container.querySelector('input[name="destino"]')).toHaveValue('/conta')
})

test('sem JavaScript o botão de enviar vem no HTML', () => {
  const html = renderToString(<ImageUpload variant="round" action="/foto" label="Sua foto" src={null} />)
  expect(html).toMatch(/<noscript>.*type="submit".*Enviar foto.*<\/noscript>/)
})

test('imagem escolhida antes de o JavaScript assumir é enviada ao montar', () => {
  vi.useFakeTimers()
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')!
  Object.defineProperty(HTMLInputElement.prototype, 'files', { configurable: true, get: () => [foto('cedo.png')] })
  try {
    render(<ImageUpload variant="round" action="/foto" label="Sua foto" src={null} />)
    act(() => vi.runOnlyPendingTimers())
    expect(enviar).toHaveBeenCalled()
  } finally {
    Object.defineProperty(HTMLInputElement.prototype, 'files', desc)
    vi.useRealTimers()
  }
})
