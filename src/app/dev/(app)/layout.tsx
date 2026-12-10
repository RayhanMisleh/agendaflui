import type { ReactNode } from 'react'
import { LogOut, UserRound } from 'lucide-react'
import { requirePlatformAdmin } from '@/server/auth/guards'
import { billingAlert } from '@/server/domain/platform/billing/queries'
import { Button, LinkButton } from '@/ui/components'
import { DevShell } from '@/ui/shells'
import { DEV_NAV } from '@/ui/shells/dev-nav'
import { logoutAdmin } from './actions'

const TEXTO_DA_FAIXA = {
  INTERRUPTED: 'O Asaas parou de avisar sobre pagamentos. Reative o webhook para os pagamentos voltarem a chegar.',
  ERROR: 'O webhook do Asaas está com erro. Os pagamentos podem não chegar.',
} as const

/** A situação do webhook do Asaas; se a consulta falhar, a faixa some em vez de derrubar o painel (só o nome do erro vai para o log). */
async function faixaDoAsaas(): Promise<string | null> {
  try {
    const estado = await billingAlert()
    return estado === null ? null : TEXTO_DA_FAIXA[estado]
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'billing_alert_failed', error: err instanceof Error ? err.name : 'unknown' }))
    return null
  }
}

/**
 * A moldura do painel dev (tema noite, menu, Meu perfil e Sair). Mora aqui, no layout, e por isso não remonta nem pisca ao
 * navegar: cada página desenha só o miolo (`ShellPage`) e cada `loading.tsx` só o esqueleto dele. O layout não roda de novo a
 * cada navegação: cada página e action também chama `requirePlatformAdmin`.
 */
export default async function DevAppLayout({ children }: { children: ReactNode }) {
  const admin = await requirePlatformAdmin()
  const faixa = await faixaDoAsaas()
  return (
    <DevShell
      nav={DEV_NAV}
      admin={{ name: admin.name }}
      banner={faixa ?? undefined}
      bannerAction={
        faixa === null ? undefined : (
          <LinkButton href="/configuracoes/asaas" size="sm" variant="secondary">
            Abrir o Asaas
          </LinkButton>
        )
      }
      accountActions={
        <>
          <LinkButton href="/perfil" variant="secondary" icon={<UserRound size={18} />}>
            Meu perfil
          </LinkButton>
          <form action={logoutAdmin}>
            <Button type="submit" variant="secondary" icon={<LogOut size={18} />}>
              Sair
            </Button>
          </form>
        </>
      }
    >
      {children}
    </DevShell>
  )
}
