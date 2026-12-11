import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { requirePlatformAdmin } from '@/server/auth/guards'
import { getBillingSettings } from '@/server/domain/platform/billing/settings'
import { getGoogleSettings } from '@/server/domain/platform/google-settings'
import { Card, StatusDot } from '@/ui/components'
import type { StateTone } from '@/ui/components'
import { ShellPage } from '@/ui/shells'
import { ConfiguracoesTabs } from '../ConfiguracoesTabs'

export const metadata: Metadata = { title: 'Configurações | Agenda Flui' }

type Integracao = { id: string; nome: string; descricao: string; href: string; tone: StateTone; situacao: string }

export default async function ConfiguracoesPage() {
  const admin = await requirePlatformAdmin()
  const [google, asaas] = await Promise.all([getGoogleSettings(admin), getBillingSettings(admin)])
  const integracoes: Integracao[] = [
    {
      id: 'google',
      nome: 'Entrar com Google',
      descricao: 'Chaves do login com Google e da Agenda Flui no Google Agenda.',
      href: '/configuracoes/google',
      tone: google.configured ? 'success' : 'neutral',
      situacao: google.configured ? 'Ligado' : 'Desligado',
    },
    {
      id: 'asaas',
      nome: 'Asaas',
      descricao: 'Cobrança das lojas: chave, webhook, multa e juros.',
      href: '/configuracoes/asaas',
      tone: asaas.connected ? (asaas.webhookStatus === 'ACTIVE' ? 'success' : 'warning') : 'neutral',
      situacao: asaas.connected ? (asaas.webhookStatus === 'ACTIVE' ? 'Conectado' : 'Conectado, webhook com problema') : 'Desconectado',
    },
  ]
  return (
    <ShellPage width="medium" title="Configurações">
      <ConfiguracoesTabs />
      <ul className="af-linklist" aria-label="Integrações">
        {integracoes.map((i) => (
          <li key={i.id}>
            <Card as="div" className="af-linkcard">
              <Link href={i.href} className="af-linkcard__link" aria-describedby={`${i.id}-desc`}>
                <span className="af-linkcard__name">{i.nome}</span>
                <ChevronRight size={20} aria-hidden="true" />
              </Link>
              <p id={`${i.id}-desc`} className="af-integration__help">
                {i.descricao}
              </p>
              <StatusDot tone={i.tone} label={i.situacao} />
            </Card>
          </li>
        ))}
      </ul>
    </ShellPage>
  )
}
