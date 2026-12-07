import { IntegrationError } from './errors'

const MAX_ATTEMPTS = 4
const BASE_WAIT_MS = 500
const MAX_RATE_LIMIT_WAIT_MS = 10_000

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const backoff = (attempt: number): number => BASE_WAIT_MS * 2 ** attempt

function rateLimitWait(res: Response, attempt: number): number {
  const seconds = Number(res.headers.get('RateLimit-Reset') ?? res.headers.get('Retry-After'))
  const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : backoff(attempt)
  return Math.min(wait, MAX_RATE_LIMIT_WAIT_MS)
}

/**
 * Repetição de uma chamada HTTP, fora do `fetchWithTimeout`. 429 espera `RateLimit-Reset`/`Retry-After` (teto 10 s) e repete em
 * qualquer método (o pedido nem foi processado). 5xx, `unavailable` e `timeout` repetem com espera crescente (500 ms × 2^n) só em
 * GET/PUT/DELETE: POST tem uma tentativa só, porque repetir uma criação sem chave de idempotência pode cobrar em dobro. Esgotadas as
 * tentativas, devolve a última resposta (ou relança o último erro) para quem chama traduzir.
 */
export async function withRetry(
  method: 'GET' | 'PUT' | 'DELETE' | 'POST',
  call: () => Promise<Response>,
  o: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<Response> {
  const sleep = o.sleep ?? defaultSleep
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= MAX_ATTEMPTS - 1
    let res: Response
    try {
      res = await call()
    } catch (err) {
      const transient = err instanceof IntegrationError && (err.code === 'timeout' || err.code === 'unavailable')
      if (method === 'POST' || !transient || last) throw err
      await sleep(backoff(attempt))
      continue
    }
    if (res.status === 429 && !last) {
      await sleep(rateLimitWait(res, attempt))
      continue
    }
    if (res.status >= 500 && method !== 'POST' && !last) {
      await sleep(backoff(attempt))
      continue
    }
    return res
  }
}
