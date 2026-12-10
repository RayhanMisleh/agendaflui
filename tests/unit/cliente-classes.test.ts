import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Toda classe `af-cl-*` escrita no código existe no CSS (uma apagada do CSS e ainda usada deixa a tela sem estilo, sem erro). */
function arquivos(dir: string, fim: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? arquivos(p, fim) : p.endsWith(fim) ? [p] : []
  })
}

// Só ganchos sem regra própria (e prefixos montados em código, que terminam em "-").
const SEM_REGRA = new Set(['af-cl-ranking', 'af-cl-redemptions', 'af-cl-services'])

test('classes af-cl usadas no código têm regra no CSS', () => {
  const css = arquivos('src/ui/styles', '.css').map((f) => readFileSync(f, 'utf8')).join('\n')
  const definidas = new Set(css.match(/\.af-cl-[a-z0-9_-]+/g)?.map((c) => c.slice(1)))
  const faltando = new Set<string>()
  for (const f of arquivos('src', '.tsx')) {
    for (const m of readFileSync(f, 'utf8').matchAll(/["'`\s](af-cl-[a-z0-9_-]+)/g)) {
      const c = m[1] ?? ''
      if (!c.endsWith('-') && !SEM_REGRA.has(c) && !definidas.has(c)) faltando.add(`${c} (${f})`)
    }
  }
  expect([...faltando]).toEqual([])
})
