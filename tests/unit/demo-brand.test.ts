import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { describe, expect, test } from 'vitest'
import { DEMO_MARCA, lerFoto, renderDemoBrandImages } from '../../scripts/demo-brand'
import { REGRAS } from '../../src/server/storage/images'
import { deriveTheme } from '../../src/shared/theme/derive'
import { storeTheme } from '../../src/shared/theme/store-theme'

const svg = (nome: string): string => readFileSync(fileURLToPath(new URL(`../../scripts/demo-fotos/${nome}`, import.meta.url)), 'utf8')

describe('marca da demonstração', () => {
  test('os SVGs não usam <text> (o nome está em curvas: não depende de fonte do servidor)', () => {
    for (const nome of ['logo.svg', 'simbolo.svg']) {
      const conteudo = svg(nome)
      expect(conteudo).toContain('<svg')
      expect(conteudo).not.toMatch(/<text[\s>]/i)
      expect(conteudo).not.toMatch(/<tspan[\s>]/i)
    }
    expect(svg('logo.svg')).toContain('<path')
  })

  test('a paleta da demo não é a da Agenda Flui nem a da demo antiga', () => {
    expect(DEMO_MARCA.nome).toBe('Vila dos Bichos Pet Shop')
    expect(['#0B6E66', '#0F766E', '#2F7D5B', '#B4432F']).not.toContain(DEMO_MARCA.primaria.toUpperCase())
    expect(['#F2A93B', '#F5B83D', '#F29A4B', '#F4C84A']).not.toContain(DEMO_MARCA.destaque.toUpperCase())
    expect(DEMO_MARCA.primaria).toMatch(/^#[0-9A-F]{6}$/i)
    expect(DEMO_MARCA.destaque).toMatch(/^#[0-9A-F]{6}$/i)
    // As cores do desenho são as da marca da demo.
    expect(svg('simbolo.svg').toUpperCase()).toContain(DEMO_MARCA.primaria.toUpperCase())
    expect(svg('simbolo.svg').toUpperCase()).toContain(DEMO_MARCA.destaque.toUpperCase())
  })

  test('a paleta passa no motor de tema sem correção nenhuma', () => {
    const tema = deriveTheme({ primary: DEMO_MARCA.primaria, accent: DEMO_MARCA.destaque, material: 'LEATHER' })
    expect(tema.signals).toEqual([])
    expect(tema.vars['--brand']).toBe(DEMO_MARCA.primaria)
    expect(tema.vars['--accent']).toBe(DEMO_MARCA.destaque)
    expect(storeTheme(tema).fellBack).toBe(false)
  })

  test('renderiza logo, símbolo e favicon como PNG nos tamanhos aceitos pelo upload', async () => {
    const imagens = await renderDemoBrandImages()
    const meta = async (bytes: Uint8Array) => sharp(Buffer.from(bytes)).metadata()
    const logo = await meta(imagens.logo)
    const simbolo = await meta(imagens.symbol)
    const favicon = await meta(imagens.favicon)
    for (const m of [logo, simbolo, favicon]) expect(m.format).toBe('png')
    expect(logo.width).toBeLessThanOrEqual(REGRAS.logo.w)
    expect(logo.height).toBeLessThanOrEqual(REGRAS.logo.h)
    expect(logo.width).toBeGreaterThan(logo.height ?? 0)
    expect(simbolo.width).toBe(simbolo.height)
    expect(simbolo.width).toBeGreaterThanOrEqual(REGRAS.symbol.min ?? 0)
    expect(simbolo.width).toBeLessThanOrEqual(REGRAS.symbol.w)
    expect(favicon.width).toBe(REGRAS.favicon.w)
    expect(favicon.height).toBe(REGRAS.favicon.h)
  })

  test('o logo não é uma imagem vazia: tem a cor da marca', async () => {
    const { logo } = await renderDemoBrandImages()
    const { data, info } = await sharp(Buffer.from(logo)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(DEMO_MARCA.primaria.slice(i, i + 2), 16))
    let primaria = 0
    for (let i = 0; i < data.length; i += info.channels) {
      if (data[i] === r && data[i + 1] === g && data[i + 2] === b && (data[i + 3] ?? 0) > 200) primaria += 1
    }
    expect(primaria).toBeGreaterThan(1000)
  })
})

describe('fotos da demonstração', () => {
  test('toda foto usada nos dados existe, é WebP e o conjunto fica abaixo de 5 MB', async () => {
    const { DEMO_BANNERS, DEMO_CLIENTES, DEMO_PREMIOS, DEMO_PRODUTOS, DEMO_PROFISSIONAIS, DEMO_SERVICOS } = await import('../../scripts/demo-data')
    const nomes = [
      ...DEMO_BANNERS.map((b) => b.foto),
      ...DEMO_SERVICOS.map((s) => s.foto),
      ...DEMO_PROFISSIONAIS.map((p) => p.foto),
      ...DEMO_PRODUTOS.map((p) => p.foto),
      ...DEMO_PREMIOS.map((p) => p.foto),
      ...DEMO_CLIENTES.flatMap((c) => c.pets.flatMap((p) => (p.foto ? [p.foto] : []))),
    ]
    expect(DEMO_PRODUTOS).toHaveLength(14)
    let total = 0
    for (const nome of new Set(nomes)) {
      const { bytes } = await lerFoto(nome)
      total += bytes.length
      expect((await sharp(Buffer.from(bytes)).metadata()).format).toBe('webp')
    }
    expect(total).toBeLessThan(5 * 1024 * 1024)
  })
})
