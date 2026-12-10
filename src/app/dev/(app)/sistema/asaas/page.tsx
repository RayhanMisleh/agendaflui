import { redirect } from 'next/navigation'
import { requirePlatformAdmin } from '@/server/auth/guards'

/** Endereço antigo do formulário do Asaas. */
export default async function AsaasAntigo() {
  await requirePlatformAdmin()
  redirect('/configuracoes/asaas')
}
