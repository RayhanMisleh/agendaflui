// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'

const m = vi.hoisted(() => ({ entries: vi.fn() }))
vi.mock('@/server/auth/guards', () => ({ requireCustomer: async () => ({ ctx: {}, customerId: 'c1' }) }))
vi.mock('@/app/app/[slug]/_lib/modulos', () => ({ modulosDaLoja: async () => ({ loyalty: true }) }))
vi.mock('@/app/app/[slug]/_lib/loja', () => ({ metadataDaLoja: async () => ({}) }))
vi.mock('@/server/domain/loyalty/ledger', () => ({ listLoyaltyEntries: m.entries }))
vi.mock('@/ui/shells', () => ({ ClientePagina: ({ children }: { children: ReactNode }) => <main>{children}</main> }))

import ExtratoPage from '@/app/app/[slug]/(area)/premios/extrato/page'

const item = (id: string) => ({ id, kind: 'EARN', points: 10, reason: null, createdLabel: '17/11/2026 11:00' })

async function abrir(cursor?: string) {
  render(await ExtratoPage({ params: Promise.resolve({ slug: 'loja-a' }), searchParams: Promise.resolve(cursor ? { cursor } : {}) }))
}

test('a paginação diz o que faz: "Mais antigos" troca a página (não soma) e "Mais recentes" volta ao topo', async () => {
  m.entries.mockResolvedValue({ items: [item('e1')], nextCursor: 'cur-2' })
  await abrir('cur-1')
  expect(screen.getByRole('link', { name: 'Mais antigos' })).toHaveAttribute('href', '/loja-a/premios/extrato?cursor=cur-2')
  expect(screen.getByRole('link', { name: 'Mais recentes' })).toHaveAttribute('href', '/loja-a/premios/extrato')
  expect(screen.queryByText('Carregar mais')).toBeNull()
})
