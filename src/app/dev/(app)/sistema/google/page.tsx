import { redirect } from 'next/navigation'
import { requirePlatformAdmin } from '@/server/auth/guards'

/** Endereço antigo do formulário do Google. */
export default async function GoogleAntigo() {
  await requirePlatformAdmin()
  redirect('/configuracoes/google')
}
