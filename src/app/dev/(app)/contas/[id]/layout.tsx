import { Suspense, type ReactNode } from 'react'
import { DoorOpen, PawPrint } from 'lucide-react'
import { paidWhileSuspendedFor } from '@/server/domain/platform/billing/queries'
import { Button, CopyButton, LinkButton, NavTabs, Card, StatusBadge, StatusDot, businessStatusDot, ShellSkeleton } from '@/ui/components'
import { ShellPage } from '@/ui/shells'
import { carregarConta } from './_data'
import { apagarConta, arquivarConta, reativarConta, suspenderConta } from './actions'
import { StatusMenu } from './StatusMenu'
import { accountTabs } from './tabs'

type Props = { children: ReactNode; params: Promise<{ id: string }> }

/** O cabeçalho da conta lê o banco no próprio layout, que o `loading.tsx` desta pasta não cobre: o esqueleto dele vem daqui. */
export default function ContaLayout(p: Props) {
  return (
    <Suspense fallback={<ShellSkeleton variant="detail" />}>
      <Conta {...p} />
    </Suspense>
  )
}

/** Cabeçalho da conta (carrega uma vez): nome, situação, "Entrar como", menu de situação e as abas. */
async function Conta({ children, params }: Props) {
  const { id } = await params
  const { admin, conta } = await carregarConta(id)
  // Suspensa e sem nada vencido: a mensalidade foi paga e a loja pode voltar.
  // Só um aviso: se a consulta falhar, o cabeçalho abre sem o banner.
  const pagouSuspensa =
    conta.status === 'SUSPENDED' &&
    (await paidWhileSuspendedFor(admin, conta.id, new Date()).catch((erro: unknown) => {
      console.error(JSON.stringify({ level: 'error', event: 'paid_while_suspended_failed', error: erro instanceof Error ? erro.name : 'unknown' }))
      return false
    }))
  return (
    <ShellPage
      title={conta.name}
      actions={
        <LinkButton href="/contas" variant="ghost">
          Voltar às contas
        </LinkButton>
      }
    >
      <Card className="af-acct">
        <div className="af-acct__row">
          <StatusDot {...businessStatusDot(conta.status)} />
          <span className="af-acct__row" aria-label="Nicho da conta" role="group">
            {conta.niche === null ? (
              <StatusBadge tone="neutral">Sem nicho</StatusBadge>
            ) : (
              <>
                <span className="af-badge af-badge--neutral">
                  <PawPrint size={14} aria-hidden="true" />
                  Pet shop
                </span>
                <StatusBadge tone="neutral">{conta.servesCats ? 'Atende gatos' : 'Só cães'}</StatusBadge>
              </>
            )}
          </span>
        </div>
        <span className="af-account__slug">
          Identificador {conta.slug}. Dono: {conta.ownerName ?? 'sem dono ativo'}.
        </span>
        <div className="af-entrylink">
          <span className="af-account__slug">Link para clientes:</span>
          <span className="af-entrylink__url">{conta.customerLinkUrl}</span>
          <CopyButton text={conta.customerLinkUrl} label="Copiar o link para clientes" />
        </div>
        <div className="af-acct__actions">
          {conta.status === 'ARCHIVED' ? (
            <Button disabled title="Reative a conta para entrar como suporte." icon={<DoorOpen size={18} />}>
              Entrar como
            </Button>
          ) : (
            // POST de formulário (nunca link GET com efeito colateral); abre o painel da conta em nova aba.
            <form method="post" action={`/contas/${conta.id}/entrar`} target="_blank">
              <Button type="submit" icon={<DoorOpen size={18} />} aria-label={`Entrar como suporte em ${conta.name}, em nova aba`}>
                Entrar como
              </Button>
            </form>
          )}
          <StatusMenu
            key={conta.status}
            name={conta.name}
            status={conta.status}
            acoes={{
              suspender: suspenderConta.bind(null, conta.id),
              reativar: reativarConta.bind(null, conta.id),
              arquivar: arquivarConta.bind(null, conta.id),
              apagar: apagarConta.bind(null, conta.id),
            }}
          />
        </div>
      </Card>
      {pagouSuspensa ? (
        <p role="status" className="af-acctform__ok">
          Pagou — pode reativar. A conta está suspensa e não tem mensalidade vencida.
        </p>
      ) : null}
      <NavTabs label="Abas da conta" items={accountTabs(conta.id)} />
      {children}
    </ShellPage>
  )
}
