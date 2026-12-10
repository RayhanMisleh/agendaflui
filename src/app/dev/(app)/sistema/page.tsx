import { redirect } from 'next/navigation'
import { requirePlatformAdmin } from '@/server/auth/guards'

/** Endereço antigo: o estado do sistema mora em Auditoria. */
export default async function SistemaAntigo() {
  await requirePlatformAdmin()
  redirect('/auditoria/sistema')
}
