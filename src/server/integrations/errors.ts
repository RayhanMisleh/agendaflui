/**
 * Falha de um serviço externo (ViaCEP, Frenet, Mercado Pago). `code` diz o tipo; a mensagem é nossa, sem texto da resposta
 * do serviço, CEP, token nem dado do cliente.
 */
export type IntegrationErrorCode = 'timeout' | 'unavailable' | 'rejected' | 'invalid_response' | 'revoked' | 'rate_limited' | 'calendar_gone'

/** Campo do formulário a que uma recusa do serviço se refere (só o nome do campo; nunca o texto do serviço). */
export type IntegrationErrorField = 'document' | 'email' | 'phone' | 'dueDate' | 'value'

export class IntegrationError extends Error {
  constructor(
    public code: IntegrationErrorCode,
    message: string,
    public field?: IntegrationErrorField,
  ) {
    super(message)
    this.name = 'IntegrationError'
  }
}
