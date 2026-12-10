import 'server-only'
import { prisma } from '@/server/db/client'
import { DomainError } from '@/server/domain/errors'
import { deletePlatformUpload } from '@/server/db/uploads'
import { ImageError, removeUploadFile, saveImage } from '@/server/storage/images'
import { AuthError } from './actor'
import { lockUserAccess } from './password-reset'
import { hitRateLimit, LIMITS, limitKey } from './rate-limit-db'

/**
 * Troca (ou, com `image: null`, remove) a foto da própria pessoa. Quem chama passa o id da SESSÃO: não há como enviar a de
 * outra. O arquivo é da plataforma (a pessoa não é de uma loja só) e o tipo vem dos bytes. Grava a nova, liga à pessoa sob
 * `lockUserAccess` e só depois do commit apaga o arquivo antigo; se a ligação falhar, a nova é desfeita. Até
 * `LIMITS.personPhoto` envios por pessoa; remover não conta.
 */
export async function setPersonPhoto(userId: string, image: { bytes: Uint8Array } | null, now: Date): Promise<void> {
  let nova: { id: string; path: string } | null = null
  if (image !== null) {
    const vez = await hitRateLimit(limitKey('foto-pessoa', userId), LIMITS.personPhoto, now)
    if (!vez.allowed) throw new AuthError('rate_limited', vez.retryAfterSec)
    try {
      nova = await saveImage({ businessId: null, data: Buffer.from(image.bytes), purpose: 'avatar', createdBy: { type: 'USER', id: userId } })
    } catch (e) {
      if (e instanceof ImageError) {
        throw new DomainError('validation', e.message, { fields: { file: e.message }, details: { imageCode: e.code } })
      }
      throw e
    }
  }
  let antiga: string | null
  try {
    antiga = await prisma.$transaction(async (tx) => {
      // Duas trocas ao mesmo tempo se enfileiram: a segunda lê a foto que a primeira deixou e apaga a antiga certa.
      await lockUserAccess(tx, userId)
      const pessoa = await tx.user.findUnique({ where: { id: userId }, select: { avatarUploadId: true } })
      if (!pessoa) throw new DomainError('not_found', 'Conta não encontrada.')
      await tx.user.update({ where: { id: userId }, data: { avatarUploadId: nova?.id ?? null } })
      return pessoa.avatarUploadId === null ? null : deletePlatformUpload(tx, pessoa.avatarUploadId)
    })
  } catch (e) {
    if (nova) {
      await deletePlatformUpload(prisma, nova.id).catch(() => null)
      await removeUploadFile(nova.path)
    }
    throw e
  }
  if (antiga !== null) await removeUploadFile(antiga)
}
