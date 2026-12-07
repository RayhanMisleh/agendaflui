export const MESSAGE_VARIABLES = [
  'nome',
  'loja',
  'valor',
  'vencimento',
  'mes',
  'link',
  'dias_atraso',
  'multa_juros',
  'valor_pago',
] as const

type MessageVariable = (typeof MESSAGE_VARIABLES)[number]

const PLACEHOLDER = /\{([^{}]*)\}/g

/** Mensagem de erro em pt-BR, ou `null` se o texto só usa variáveis conhecidas e não tem chaves soltas. */
export function validateTemplate(text: string): string | null {
  for (const m of text.matchAll(PLACEHOLDER)) {
    const name = m[1] ?? ''
    if (!(MESSAGE_VARIABLES as readonly string[]).includes(name)) return `Variável desconhecida: {${name}}.`
  }
  if (/[{}]/.test(text.replace(PLACEHOLDER, ''))) return 'O texto tem chave { ou } sem par.'
  return null
}

export function renderMessage(text: string, vars: Record<MessageVariable, string>): string {
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    (MESSAGE_VARIABLES as readonly string[]).includes(name) ? vars[name as MessageVariable] : whole,
  )
}

/** Link do WhatsApp; o telefone já vem normalizado com DDI, então não prefixa `55`. */
export function whatsappUrl(phone: string | null, text: string): string | null {
  const digits = (phone ?? '').replace(/\D/g, '')
  if (digits.length < 10) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}

function percent(bp: number): string {
  return `${String(bp / 100).replace('.', ',')}%`
}

/** Texto de multa e juros para a variável `{multa_juros}`; vazio se ambos forem 0. */
export function fineInterestText(fineBp: number, interestMonthBp: number): string {
  const parts: string[] = []
  if (fineBp > 0) parts.push(`multa de ${percent(fineBp)}`)
  if (interestMonthBp > 0) parts.push(`juros de ${percent(interestMonthBp)} ao mês`)
  return parts.length === 0 ? '' : `Após o vencimento: ${parts.join(' e ')}.`
}
