import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'vitest'

const RAIZ = process.cwd()
const SRC = join(RAIZ, 'src')
const ARQUIVO_DOS_SEGREDOS = 'src/server/domain/platform/asaas-secrets.ts'
/** O módulo que devolve a chave em texto para as ações da cobrança (`credsOrThrow`): mesma regra do leitor. */
const ARQUIVO_DAS_CREDENCIAIS = 'src/server/domain/platform/billing/creds.ts'
/** Só o domínio da cobrança lê a chave do Asaas em texto. A mesma lista vive no ESLint (`semSegredosAsaas`). */
const PASTAS_LIBERADAS = ['src/server/domain/platform/billing/']
/** Texto entre aspas cujo caminho termina em `/asaas-secrets`, com ou sem extensão (`.js`, `.ts`, `.mjs`...). */
const REFERENCIA = /['"`][^'"`\n]*\/(?:asaas-secrets|billing\/creds)(?:\.[cm]?[jt]sx?)?['"`]/
/** Reexportação do leitor (`export * from`, `export { x } from`, `export type { x } from`): vale para qualquer pasta. */
const REEXPORTACAO = /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*['"`][^'"`\n]*(?:asaas-secrets|billing\/creds)(?:\.[cm]?[jt]sx?)?['"`]/

function arquivos(pasta: string): string[] {
  return (readdirSync(pasta, { recursive: true, encoding: 'utf8' }) as string[])
    .filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f) && !f.includes('db/generated/'))
    .map((f) => relative(RAIZ, join(pasta, f)).split('\\').join('/'))
}

/** Os arquivos (fora o próprio leitor) que citam `asaas-secrets` em import, require, import() ou texto. */
function importadores(): string[] {
  return arquivos(SRC).filter((f) => f !== ARQUIVO_DOS_SEGREDOS && REFERENCIA.test(readFileSync(join(RAIZ, f), 'utf8')))
}

describe('quem pode importar o leitor da chave do Asaas', () => {
  test('o leitor existe onde o teste espera', () => {
    expect(arquivos(SRC)).toContain(ARQUIVO_DOS_SEGREDOS)
    expect(arquivos(SRC)).toContain(ARQUIVO_DAS_CREDENCIAIS)
  })

  test('a varredura reconhece import estático, dinâmico, relativo, com extensão e reexportação', () => {
    for (const amostra of [
      "import { x } from '@/server/domain/platform/asaas-secrets'",
      "const m = await import('../asaas-secrets')",
      'const m = require("./asaas-secrets")',
      "import { credsOrThrow } from '@/server/domain/platform/billing/creds'",
      "const m = await import('../billing/creds.ts')",
      "import { x } from './asaas-secrets.ts'",
    ]) {
      expect(REFERENCIA.test(amostra), amostra).toBe(true)
    }
    for (const amostra of [
      "export { readAsaasCreds } from './asaas-secrets'",
      "export * from './asaas-secrets.js'",
      "export { credsOrThrow } from './billing/creds'",
      "export type { X } from './asaas-secrets'",
      "export {\n  a,\n  b,\n} from './asaas-secrets'",
    ]) {
      expect(REEXPORTACAO.test(amostra), amostra).toBe(true)
    }
    expect(REFERENCIA.test("import { y } from '@/server/domain/platform/google-secrets'")).toBe(false)
  })

  test('só o domínio da cobrança o importa', () => {
    const indevidos = importadores().filter((f) => !PASTAS_LIBERADAS.some((p) => f.startsWith(p)))
    expect(indevidos).toEqual([])
  })

  test('nenhum arquivo reexporta o leitor, em pasta nenhuma', () => {
    const reexportam = arquivos(SRC).filter((f) => REEXPORTACAO.test(readFileSync(join(RAIZ, f), 'utf8')))
    expect(reexportam).toEqual([])
  })

  test('telas, ações, rotas e a camada de integrações não o importam', () => {
    for (const f of importadores()) {
      expect(f.startsWith('src/app/'), f).toBe(false)
      expect(f.startsWith('src/ui/'), f).toBe(false)
      expect(f.startsWith('src/server/api/'), f).toBe(false)
      expect(f.startsWith('src/server/integrations/'), f).toBe(false)
    }
  })
})
