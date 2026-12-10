import type { Prisma, Upload } from './generated/client'
import { prisma } from './client'

/**
 * Grava um upload da plataforma (sem conta). Uploads de conta passam por `tenantDb`.
 * É a única gravação com o cliente cru fora de `tenantDb` para esse modelo.
 */
export function createPlatformUpload(data: Omit<Prisma.UploadUncheckedCreateInput, 'businessId'>): Promise<Upload> {
  return prisma.upload.create({ data: { ...data, businessId: null } })
}

/** Apaga o registro de um upload da plataforma (nunca o de uma conta); devolve o caminho do arquivo, ou `null` se não havia. */
export async function deletePlatformUpload(db: Pick<Prisma.TransactionClient, 'upload'>, id: string): Promise<string | null> {
  const upload = await db.upload.findFirst({ where: { id, businessId: null }, select: { path: true } })
  if (!upload) return null
  await db.upload.deleteMany({ where: { id, businessId: null } })
  return upload.path
}
