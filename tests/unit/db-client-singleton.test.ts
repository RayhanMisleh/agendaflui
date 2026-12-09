import { afterEach, describe, expect, it, vi } from 'vitest'

// O build de produção do Next carrega `client.ts` em mais de uma cópia do módulo (páginas, rotas e o agendador). Cada cópia
// que criasse o seu cliente abriria um pool próprio de conexões, e juntos passariam do limite do banco.
describe('cliente Prisma', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('é um só por processo, mesmo com várias cópias do módulo em produção', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('APP_HOST', 'app.agendaflui.test')
    vi.stubEnv('DEV_HOST', 'dev.agendaflui.test')
    vi.resetModules()
    const primeira = (await import('@/server/db/client')).prisma
    vi.resetModules()
    const segunda = (await import('@/server/db/client')).prisma
    // Comparação direta: o cliente é um proxy que o diff do `toBe` não consegue imprimir.
    expect(segunda === primeira).toBe(true)
  })
})
