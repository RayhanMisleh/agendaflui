import { describe, expect, it } from 'vitest'
import {
  fineInterestText,
  MESSAGE_VARIABLES,
  renderMessage,
  validateTemplate,
  whatsappUrl,
} from '@/server/domain/platform/billing/messages'

const vars = Object.fromEntries(MESSAGE_VARIABLES.map((v) => [v, `<${v}>`])) as Record<
  (typeof MESSAGE_VARIABLES)[number],
  string
>

describe('mensagens', () => {
  it('valida variáveis e chaves soltas', () => {
    expect(validateTemplate('Olá, {nome}. {link}')).toBeNull()
    expect(validateTemplate('Seu CPF {cpf}')).toMatch(/cpf/)
    expect(validateTemplate('Olá {nome')).not.toBeNull()
    expect(validateTemplate('Olá nome}')).not.toBeNull()
    expect(validateTemplate('{}')).not.toBeNull()
  })

  it('renderiza e repete variáveis', () => {
    expect(renderMessage('Olá, {nome}. {link} {nome}', { ...vars, nome: 'Ana', link: 'https://x' })).toBe(
      'Olá, Ana. https://x Ana',
    )
  })

  it('monta o link do WhatsApp sem prefixar 55', () => {
    expect(whatsappUrl('5511987654321', 'a b')).toBe('https://wa.me/5511987654321?text=a%20b')
    expect(whatsappUrl('+55 (11) 98765-4321', 'x')).toBe('https://wa.me/5511987654321?text=x')
    expect(whatsappUrl(null, 'x')).toBeNull()
    expect(whatsappUrl('123456789', 'x')).toBeNull()
  })

  it('descreve multa e juros', () => {
    expect(fineInterestText(200, 100)).toBe('Após o vencimento: multa de 2% e juros de 1% ao mês.')
    expect(fineInterestText(200, 150)).toBe('Após o vencimento: multa de 2% e juros de 1,5% ao mês.')
    expect(fineInterestText(200, 0)).toBe('Após o vencimento: multa de 2%.')
    expect(fineInterestText(0, 100)).toBe('Após o vencimento: juros de 1% ao mês.')
    expect(fineInterestText(0, 0)).toBe('')
  })
})
