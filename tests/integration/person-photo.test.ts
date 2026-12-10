import sharp from 'sharp'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { getPersonAccount } from '@/server/auth/person-account'
import { setPersonPhoto } from '@/server/auth/person-photo'
import { LIMITS } from '@/server/auth/rate-limit-db'
import { deleteStoreAccount } from '@/server/auth/store-leave'
import { customerPersonAvatarUrl } from '@/server/auth/user-public'
import { prisma } from '@/server/db/client'
import { getStorage } from '@/server/storage/storage'
import { addMinutes } from '@/server/time'
import { entrarComoCliente } from '../setup/cliente'
import { resetDb } from '../setup/db'
import { makeBusiness, makeCustomer, makeUpload, makeUser } from '../setup/factories'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }),
  headers: async () => new Headers(),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${to}`), { to })
  },
  notFound: (): never => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))

import * as rota from '@/app/app/conta/foto/route'

const AGORA = new Date('2026-12-01T12:00:00.000Z')
const OK = { host: 'app.localhost:3000', origin: 'http://app.localhost:3000' }
const png = async (cor = '#0e4f5c') => new Uint8Array(await sharp({ create: { width: 300, height: 200, channels: 3, background: cor } }).png().toBuffer())
const arquivo = async () => new File([await png()], 'f.png', { type: 'image/png' })
const fotoDe = (id: string) => prisma.user.findUniqueOrThrow({ where: { id }, include: { avatar: true } }).then((u) => u.avatar)

function pedido(campos: Record<string, string | File>, headers: Record<string, string> = OK): Request {
  const fd = new FormData()
  for (const [k, v] of Object.entries(campos)) fd.set(k, v)
  return new Request('http://app.localhost:3000/conta/foto', { method: 'POST', headers, body: fd })
}

beforeEach(async () => {
  jar.clear()
  await resetDb()
})

describe('setPersonPhoto', () => {
  test('grava sem conta, quadrada; trocar apaga o registro e o arquivo antigos; remover limpa tudo', async () => {
    const u = await makeUser()
    await setPersonPhoto(u.id, { bytes: await png() }, AGORA)
    const primeira = await fotoDe(u.id)
    expect(primeira).toMatchObject({ businessId: null, width: 200, height: 200, createdByType: 'USER', createdById: u.id })
    expect((await getPersonAccount(u.id, null)).avatarUrl).toBe(`/arquivos/${primeira!.path}`)
    await setPersonPhoto(u.id, { bytes: await png('#f2a93b') }, AGORA)
    const segunda = await fotoDe(u.id)
    expect(segunda!.id).not.toBe(primeira!.id)
    expect(await prisma.upload.count()).toBe(1)
    expect(await getStorage().get(primeira!.path)).toBeNull()
    await setPersonPhoto(u.id, null, AGORA)
    expect(await fotoDe(u.id)).toBeNull()
    expect(await prisma.upload.count()).toBe(0)
    expect(await getStorage().get(segunda!.path)).toBeNull()
  })

  test('duas trocas ao mesmo tempo deixam uma foto só, sem sobra', async () => {
    const u = await makeUser()
    await Promise.all([setPersonPhoto(u.id, { bytes: await png() }, AGORA), setPersonPhoto(u.id, { bytes: await png('#f2a93b') }, AGORA)])
    expect(await fotoDe(u.id)).not.toBeNull()
    expect(await prisma.upload.count()).toBe(1)
  })

  test('pessoa que não existe mais: a imagem nova é desfeita', async () => {
    await expect(setPersonPhoto('00000000-0000-4000-8000-000000000000', { bytes: await png() }, AGORA)).rejects.toMatchObject({ code: 'not_found' })
    expect(await prisma.upload.count()).toBe(0)
  })

  test('o que não é imagem é recusado e a foto atual fica', async () => {
    const u = await makeUser()
    await setPersonPhoto(u.id, { bytes: await png() }, AGORA)
    await expect(setPersonPhoto(u.id, { bytes: new TextEncoder().encode('oi') }, AGORA)).rejects.toMatchObject({ code: 'validation', details: { imageCode: 'not_an_image' } })
    expect(await fotoDe(u.id)).not.toBeNull()
  })

  test('passou do limite por hora: recusa até a janela virar; remover não conta', async () => {
    const u = await makeUser()
    const ruim = { bytes: new TextEncoder().encode('oi') }
    for (let i = 0; i < LIMITS.personPhoto.limit; i++) await setPersonPhoto(u.id, ruim, AGORA).catch(() => undefined)
    await expect(setPersonPhoto(u.id, { bytes: await png() }, AGORA)).rejects.toMatchObject({ code: 'rate_limited' })
    await setPersonPhoto(u.id, null, AGORA)
    await setPersonPhoto(u.id, { bytes: await png() }, addMinutes(AGORA, 61))
    expect(await fotoDe(u.id)).not.toBeNull()
  })
})

describe('quem vê a foto', () => {
  test('a ficha da loja a lê só de cliente da própria conta, ligado a uma pessoa', async () => {
    const a = await makeBusiness()
    const b = await makeBusiness()
    const u = await makeUser()
    const cliente = await makeCustomer(a.id, { userId: u.id })
    const balcao = await makeCustomer(a.id)
    await setPersonPhoto(u.id, { bytes: await png() }, AGORA)
    expect(await customerPersonAvatarUrl(a.id, cliente.id)).toBe(`/arquivos/${(await fotoDe(u.id))!.path}`)
    expect(await customerPersonAvatarUrl(b.id, cliente.id)).toBeNull()
    expect(await customerPersonAvatarUrl(a.id, balcao.id)).toBeNull()
  })

  test('sair da única loja apaga a pessoa, o registro e o arquivo da foto', async () => {
    const b = await makeBusiness()
    const u = await makeUser()
    const cliente = await makeCustomer(b.id, { userId: u.id })
    await setPersonPhoto(u.id, { bytes: await png() }, AGORA)
    const foto = await fotoDe(u.id)
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: null } })
    const r = await deleteStoreAccount({ userId: u.id, businessId: b.id, customerId: cliente.id, confirm: 'excluir', sessionToken: 'x' }, {}, AGORA)
    expect(r.personDeleted).toBe(true)
    expect(await prisma.upload.count()).toBe(0)
    expect(await getStorage().get(foto!.path)).toBeNull()
  })
})

describe('rota /conta/foto', () => {
  async function entrar() {
    const b = await makeBusiness()
    const cliente = await makeCustomer(b.id)
    await entrarComoCliente(jar, b.id, cliente.id)
    const { userId } = await prisma.customer.findUniqueOrThrow({ where: { id: cliente.id } })
    return { slug: b.slug, userId: userId as string }
  }

  test('só aceita POST, envia e remove a da pessoa da sessão e volta à tela de origem', async () => {
    expect(Object.keys(rota)).toEqual(['POST'])
    const { slug, userId } = await entrar()
    const outra = await makeUser()
    const r = await rota.POST(pedido({ file: await arquivo(), destino: `/${slug}/mais`, userId: outra.id }))
    expect([r.status, r.headers.get('location')]).toEqual([303, `/${slug}/mais?foto=ok`])
    expect(await fotoDe(userId)).not.toBeNull()
    expect(await fotoDe(outra.id)).toBeNull()
    expect((await rota.POST(pedido({ intent: 'remove' }))).headers.get('location')).toBe('/conta?foto=removed')
    expect(await fotoDe(userId)).toBeNull()
  })

  test('destino de fora é ignorado', async () => {
    await entrar()
    for (const destino of ['https://evil.example/mais', '//evil.example/mais', '/a/../mais', '/painel']) {
      expect((await rota.POST(pedido({ intent: 'remove', destino }))).headers.get('location')).toBe('/conta?foto=removed')
    }
  })

  test('sem sessão vai para entrar; origem de fora é 403; nada é gravado', async () => {
    await expect(rota.POST(pedido({ file: await arquivo() }))).rejects.toThrow('NEXT_REDIRECT /entrar')
    await entrar()
    expect((await rota.POST(pedido({ file: await arquivo() }, { host: OK.host, origin: 'http://evil.example' }))).status).toBe(403)
    expect((await rota.POST(pedido({ file: await arquivo() }, { host: OK.host }))).status).toBe(403)
    expect(await prisma.upload.count()).toBe(0)
  })

  test('grande demais, sem arquivo e o que não é imagem voltam com o código', async () => {
    await entrar()
    const codigo = async (campos: Record<string, string | File>) => (await rota.POST(pedido(campos))).headers.get('location')
    expect(await codigo({})).toBe('/conta?foto=no_file')
    expect(await codigo({ file: new File([new Uint8Array(8 * 1024 * 1024 + 10)], 'g.png') })).toBe('/conta?foto=too_large')
    expect(await codigo({ file: new File(['oi'], 'x.txt') })).toBe('/conta?foto=not_an_image')
    expect(await prisma.upload.count()).toBe(0)
  })
})

test('a troca da foto da pessoa nunca apaga upload de uma loja', async () => {
  const b = await makeBusiness()
  const daLoja = await makeUpload(b.id)
  const u = await makeUser({ avatarUploadId: daLoja.id })
  await setPersonPhoto(u.id, null, AGORA)
  expect(await prisma.upload.findUnique({ where: { id: daLoja.id } })).not.toBeNull()
})
