// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const estado = vi.hoisted(() => ({ google: true, asaas: 'ACTIVE' as 'ACTIVE' | 'ERROR' | 'DISCONNECTED', redirecionou: [] as string[] }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/configuracoes',
  redirect: (destino: string) => {
    estado.redirecionou.push(destino)
  },
}))
vi.mock('@/server/auth/guards', () => ({ requirePlatformAdmin: async () => ({ kind: 'platform_admin', adminId: 'a1', name: 'Rayhan' }) }))
vi.mock('@/server/domain/platform/google-settings', () => ({ getGoogleSettings: async () => ({ configured: estado.google }) }))
vi.mock('@/server/domain/platform/billing/settings', () => ({
  getBillingSettings: async () => ({ connected: estado.asaas !== 'DISCONNECTED', webhookStatus: estado.asaas }),
}))

import ConfiguracoesPage from '@/app/dev/(app)/configuracoes/(indice)/page'
import SistemaAntigo from '@/app/dev/(app)/sistema/page'
import GoogleAntigo from '@/app/dev/(app)/sistema/google/page'
import AsaasAntigo from '@/app/dev/(app)/sistema/asaas/page'

beforeEach(() => {
  estado.google = true
  estado.asaas = 'ACTIVE'
  estado.redirecionou = []
})

describe('Configurações, Integrações', () => {
  test('lista Google e Asaas, cada um levando ao formulário e com a situação', async () => {
    render(await ConfiguracoesPage())
    expect(screen.getByRole('link', { name: /Entrar com Google/ })).toHaveAttribute('href', '/configuracoes/google')
    expect(screen.getByRole('link', { name: /Asaas/ })).toHaveAttribute('href', '/configuracoes/asaas')
    expect(screen.getByText('Ligado')).toBeInTheDocument()
    expect(screen.getByText('Conectado')).toBeInTheDocument()
  })

  test('Google desligado, Asaas desconectado e Asaas com webhook problemático', async () => {
    estado.google = false
    estado.asaas = 'DISCONNECTED'
    const { unmount } = render(await ConfiguracoesPage())
    expect(screen.getByText('Desligado')).toBeInTheDocument()
    expect(screen.getByText('Desconectado')).toBeInTheDocument()
    unmount()
    estado.asaas = 'ERROR'
    render(await ConfiguracoesPage())
    expect(screen.getByText('Conectado, webhook com problema')).toBeInTheDocument()
  })
})

test('os endereços antigos de /sistema redirecionam para os novos', async () => {
  await SistemaAntigo()
  await GoogleAntigo()
  await AsaasAntigo()
  expect(estado.redirecionou).toEqual(['/auditoria/sistema', '/configuracoes/google', '/configuracoes/asaas'])
})
