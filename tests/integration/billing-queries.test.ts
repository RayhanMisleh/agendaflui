import { beforeEach, describe, expect, test } from 'vitest'
import type { Actor } from '@/server/auth/actor'
import { prisma } from '@/server/db/client'
import type { BillingPaymentStatus, Business } from '@/server/db/generated/client'
import {
  billingAlert,
  billingKpis,
  billingOverview,
  billingSituations,
  businessBilling,
  decodePaymentCursor,
  encodePaymentCursor,
  listPayments,
  paidWhileSuspendedFor,
  reminderQueue,
  suspensionReview,
} from '@/server/domain/platform/billing/queries'
import { DEFAULT_REMINDER_STEPS } from '@/server/domain/platform/billing/reminders'
import { localToDbDate } from '@/server/time'
import { resetDb } from '../setup/db'
import { domainError } from '../setup/expect'
import { makeBusiness, makePlatformAdmin, makeUser } from '../setup/factories'

type PlatformAdminActor = Extract<Actor, { kind: 'platform_admin' }>

// Segunda-feira, 15/03/2027 (São Paulo).
const NOW = new Date('2027-03-15T12:00:00Z')

let admin: PlatformAdminActor
let seq = 0

type Mes = { due: string; status?: BillingPaymentStatus; value?: number; created?: string; paidAt?: Date; original?: string }

async function loja(
  nome: string,
  o: { status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED'; owner?: { name: string; phone: string | null } | null; phone?: string | null; paused?: boolean; sub?: 'ACTIVE' | 'CANCELED' | 'CANCEL_FAILED' | null; value?: number; meses?: Mes[] } = {},
): Promise<Business> {
  const business = await makeBusiness({ name: nome, searchName: nome.toLowerCase(), status: o.status ?? 'ACTIVE', phone: o.phone ?? null })
  if (o.owner) {
    const user = await makeUser({ name: o.owner.name, phone: o.owner.phone })
    await prisma.membership.create({ data: { businessId: business.id, userId: user.id, role: 'OWNER' } })
  }
  if (o.sub === null) return business
  seq += 1
  await prisma.billingCustomer.create({ data: { businessId: business.id, environment: 'SANDBOX', asaasCustomerId: `cus_${seq}`, document: '12345678909', publicToken: `token${seq}` } })
  const sub = await prisma.billingSubscription.create({
    data: { businessId: business.id, status: o.sub ?? 'ACTIVE', valueCents: o.value ?? 9900, firstDueDate: localToDbDate('2027-01-10'), method: 'PIX', remindersPaused: o.paused ?? false },
  })
  for (const m of o.meses ?? []) {
    seq += 1
    await prisma.billingPayment.create({
      data: {
        businessId: business.id,
        subscriptionId: sub.id,
        asaasPaymentId: `pay_${seq}`,
        dueDate: localToDbDate(m.due),
        originalDueDate: localToDbDate(m.original ?? m.due),
        valueCents: m.value ?? 9900,
        status: m.status ?? 'PENDING',
        billingType: 'PIX',
        paidAt: m.paidAt ?? null,
        createdAt: new Date(`${m.created ?? '2027-02-01'}T12:00:00Z`),
      },
    })
  }
  return business
}

beforeEach(async () => {
  await resetDb()
  const a = await makePlatformAdmin()
  admin = { kind: 'platform_admin', adminId: a.id, name: a.name }
})

/** Quatro lojas: em dia, vence em 2 dias, vencida há 12 dias (com um mês mais velho) e arquivada vencida. */
async function cena() {
  await prisma.billingSettings.create({ data: { id: 1 } })
  const emDia = await loja('Em Dia', { owner: { name: 'Ana Souza', phone: '5511911110000' }, value: 5000, meses: [{ due: '2027-04-05', value: 5000 }] })
  const venceLogo = await loja('Vence Logo', { owner: { name: 'Bia Lima', phone: '5511922220000' }, meses: [{ due: '2027-03-17' }] })
  const vencida = await loja('Vencida', { value: 12000, meses: [{ due: '2027-03-03', value: 12000, created: '2027-02-01' }] })
  const arquivada = await loja('Arquivada', { status: 'ARCHIVED', value: 7000, meses: [{ due: '2027-02-03', value: 7000 }] })
  return { emDia, venceLogo, vencida, arquivada }
}

describe('billingKpis', () => {
  test('sem nada: zeros e inadimplência nula', async () => {
    expect(await billingKpis(admin, NOW)).toEqual({ toReceiveMonthCents: 0, receivedMonthCents: 0, overdueCents: 0, mrrCents: 0, delinquencyPct: null, next7DaysCents: 0 })
  })

  test('arquivada fica fora; vencido só da vencida; inadimplência = vencido / (vencido + recebido)', async () => {
    await cena()
    await loja('Pagou', { value: 3000, meses: [{ due: '2027-03-05', status: 'RECEIVED', value: 3000, paidAt: new Date('2027-03-04T15:00:00Z') }] })
    const k = await billingKpis(admin, NOW)
    expect(k.overdueCents).toBe(12000)
    expect(k.receivedMonthCents).toBe(3000)
    expect(k.toReceiveMonthCents).toBe(9900)
    expect(k.next7DaysCents).toBe(9900)
    expect(k.mrrCents).toBe(5000 + 9900 + 12000 + 3000)
    expect(k.delinquencyPct).toBe(80)
  })

  test('recebido no mês usa o vencimento quando não há paidAt e ignora outro mês', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    await loja('A', { meses: [{ due: '2027-03-01', status: 'RECEIVED_IN_CASH', value: 1000 }, { due: '2027-02-27', status: 'RECEIVED', value: 2000, paidAt: new Date('2027-02-27T15:00:00Z') }] })
    expect((await billingKpis(admin, NOW)).receivedMonthCents).toBe(1000)
  })
})

describe('reminderQueue', () => {
  test('mostra a que vence em 2 dias (BEFORE) e a vencida (OVERDUE_3); sem arquivada; uma linha por loja', async () => {
    const c = await cena()
    await prisma.billingPayment.create({
      data: {
        businessId: c.vencida.id,
        subscriptionId: (await prisma.billingSubscription.findFirstOrThrow({ where: { businessId: c.vencida.id } })).id,
        asaasPaymentId: 'pay_extra',
        dueDate: localToDbDate('2027-02-03'),
        originalDueDate: localToDbDate('2027-02-03'),
        valueCents: 12000,
        status: 'OVERDUE',
        createdAt: new Date('2027-01-01T12:00:00Z'),
      },
    })
    const q = await reminderQueue(admin, NOW)
    expect(q.map((r) => [r.businessName, r.step])).toEqual([
      ['Vencida', 'OVERDUE_3'],
      ['Vence Logo', 'BEFORE'],
    ])
    const vence = q.find((r) => r.businessName === 'Vence Logo')
    expect(vence).toMatchObject({ ownerFirstName: 'Bia', phone: '5511922220000', month: 'mar/2027', dueDate: '2027-03-17', daysOverdue: 0 })
    expect(vence?.message).toContain('Olá, Bia.')
    expect(vence?.message).toContain('R$ 99,00')
    expect(vence?.message).toContain('/pagar/token')
    expect(vence?.whatsappUrl).toMatch(/^https:\/\/wa\.me\/5511922220000\?text=/)
    expect(vence?.whatsappDisabledReason).toBeNull()
    const velha = q.find((r) => r.businessName === 'Vencida')
    expect(velha).toMatchObject({ dueDate: '2027-02-03', daysOverdue: 40, month: 'fev/2027' })
  })

  test('loja sem dono ativo e sem telefone entra na fila, com o nome da loja e o WhatsApp desabilitado', async () => {
    await cena()
    const q = await reminderQueue(admin, NOW)
    const r = q.find((x) => x.businessName === 'Vencida')
    expect(r).toBeDefined()
    expect(r?.message.startsWith('Olá, Vencida.')).toBe(true)
    expect(r?.ownerFirstName).toBe('Vencida')
    expect(r?.phone).toBeNull()
    expect(r?.whatsappUrl).toBeNull()
    expect(r?.whatsappDisabledReason).toBeTruthy()
  })

  test('telefone: o do dono primeiro, depois o da loja', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    await loja('Só Loja', { phone: '5511933330000', meses: [{ due: '2027-03-17' }] })
    const r = (await reminderQueue(admin, NOW))[0]
    expect(r?.phone).toBe('5511933330000')
    expect(r?.whatsappUrl).toContain('wa.me/5511933330000')
  })

  test('avisos pausados, assinatura cancelada e etapa já marcada tiram a loja da fila', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    await loja('Pausada', { paused: true, meses: [{ due: '2027-03-17' }] })
    await loja('Cancelada', { sub: 'CANCELED', meses: [{ due: '2027-03-17' }] })
    const marcada = await loja('Marcada', { meses: [{ due: '2027-03-17' }] })
    expect(await reminderQueue(admin, NOW)).toHaveLength(1)
    const p = await prisma.billingPayment.findFirstOrThrow({ where: { businessId: marcada.id } })
    await prisma.billingReminder.create({ data: { paymentId: p.id, businessId: marcada.id, step: 'BEFORE', status: 'SENT' } })
    expect(await reminderQueue(admin, NOW)).toHaveLength(0)
  })

  test('mês futuro além da janela não entra na fila nem na aba "a pagar"', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    await loja('Futuro', { meses: [{ due: '2027-03-30' }] })
    expect(await reminderQueue(admin, NOW)).toEqual([])
    const r = await listPayments(admin, { tab: 'payable' }, null, NOW)
    expect(r.rows).toEqual([])
    expect((await listPayments(admin, { tab: 'all' }, null, NOW)).rows).toHaveLength(1)
  })

  test('mês pago há poucos dias dá a etapa de agradecimento; pago há mais de 7 dias, não', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    await loja('Pagou Ontem', { meses: [{ due: '2027-03-10', status: 'RECEIVED', paidAt: new Date('2027-03-14T15:00:00Z') }] })
    await loja('Pagou Antes', { meses: [{ due: '2027-03-01', status: 'RECEIVED', paidAt: new Date('2027-03-02T15:00:00Z') }] })
    const q = await reminderQueue(admin, NOW)
    expect(q.map((r) => [r.businessName, r.step])).toEqual([['Pagou Ontem', 'PAID']])
    expect(q[0]?.message).toContain('Recebemos o pagamento')
  })
})

describe('reminderQueue: horizonte, link e telefone', () => {
  test('etapa BEFORE maior que a janela: o mês a 14 dias entra na fila com BEFORE', async () => {
    await prisma.billingSettings.create({
      data: { id: 1, payableWindowDays: 10, reminderSteps: DEFAULT_REMINDER_STEPS.map((x) => (x.step === 'BEFORE' ? { ...x, days: 15 } : x)) },
    })
    await loja('Longe', { meses: [{ due: '2027-03-29' }] })
    const q = await reminderQueue(admin, NOW)
    expect(q.map((r) => [r.businessName, r.step])).toEqual([['Longe', 'BEFORE']])
    expect((await listPayments(admin, { tab: 'payable' }, null, NOW)).rows).toEqual([])
  })

  test('sem link de pagamento a loja continua na fila, sem WhatsApp e com o motivo', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Sem Link', { phone: '5511933330000', meses: [{ due: '2027-03-17' }] })
    await prisma.billingCustomer.delete({ where: { businessId: l.id } })
    const r = (await reminderQueue(admin, NOW))[0]
    expect(r?.businessName).toBe('Sem Link')
    expect(r?.message).toContain('(link indisponível)')
    expect(r?.whatsappUrl).toBeNull()
    expect(r?.whatsappDisabledReason).toMatch(/link/i)
  })

  test('telefone do dono vazio ou só espaços cai no telefone da loja', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    await loja('Dono Vazio', { owner: { name: 'Caio Dias', phone: '  ' }, phone: '5511944440000', meses: [{ due: '2027-03-17' }] })
    const r = (await reminderQueue(admin, NOW))[0]
    expect(r?.phone).toBe('5511944440000')
    expect(r?.whatsappUrl).toContain('wa.me/5511944440000')
  })
})

describe('suspensionReview', () => {
  test('traz a vencida há 12+ dias e a loja suspensa sem vencido', async () => {
    const c = await cena()
    await loja('Suspensa Paga', { status: 'SUSPENDED', meses: [{ due: '2027-03-01', status: 'RECEIVED', paidAt: new Date('2027-03-02T15:00:00Z') }] })
    await loja('Suspensa Sem Cobrança', { status: 'SUSPENDED', sub: null })
    await prisma.billingSettings.update({ where: { id: 1 }, data: { suspensionReviewDays: 10 } })
    const p = await prisma.billingPayment.findFirstOrThrow({ where: { businessId: c.vencida.id } })
    await prisma.billingReminder.create({ data: { paymentId: p.id, businessId: c.vencida.id, step: 'OVERDUE_2', status: 'SENT' } })
    const r = await suspensionReview(admin, NOW)
    expect(r.overdue).toHaveLength(1)
    expect(r.overdue[0]).toMatchObject({ businessId: c.vencida.id, overdueCents: 12000, daysOverdue: 12 })
    expect(r.overdue[0]?.lastReminder?.step).toBe('OVERDUE_2')
    expect(r.paidSuspended.map((x) => x.businessName)).toEqual(['Suspensa Paga'])
    await prisma.billingSettings.update({ where: { id: 1 }, data: { suspensionReviewDays: 20 } })
    expect((await suspensionReview(admin, NOW)).overdue).toEqual([])
  })
})

describe('listPayments', () => {
  test('pagina 45 meses em 40 + 5, sem repetir', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const meses: Mes[] = Array.from({ length: 45 }, (_, i) => {
      const total = 2023 * 12 + i
      return { due: `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-10`, status: 'RECEIVED' as const }
    })
    await loja('Antiga', { meses })
    const p1 = await listPayments(admin, { tab: 'all' }, null, NOW)
    expect(p1.rows).toHaveLength(40)
    expect(p1.nextCursor).not.toBeNull()
    const p2 = await listPayments(admin, { tab: 'all' }, p1.nextCursor, NOW)
    expect(p2.rows).toHaveLength(5)
    expect(p2.nextCursor).toBeNull()
    const ids = new Set([...p1.rows, ...p2.rows].map((r) => r.paymentId))
    expect(ids.size).toBe(45)
    const due = [...p1.rows, ...p2.rows].map((r) => r.dueDate)
    expect(due).toEqual([...due].sort().reverse())
  })

  test('cursor adulterado: Cursor inválido', async () => {
    for (const c of ['x', 'AAAA', Buffer.from('2027-13-40|abc').toString('base64url'), Buffer.from('2027-03-01|00000000-0000-4000-8000-000000000000|x').toString('base64url'), '***']) {
      const e = await domainError(listPayments(admin, { tab: 'all' }, c, NOW))
      expect([e.code, e.message]).toEqual(['validation', 'Cursor inválido.'])
    }
    expect(decodePaymentCursor(encodePaymentCursor('2027-03-01', '00000000-0000-4000-8000-000000000000'))).toEqual({ dueDate: '2027-03-01', id: '00000000-0000-4000-8000-000000000000' })
  })

  test('aba vencidas usa o vencido efetivo (PENDING com data passada entra) e mostra status efetivo', async () => {
    await cena()
    const r = await listPayments(admin, { tab: 'overdue' }, null, NOW)
    expect(r.rows.map((x) => [x.businessName, x.status])).toEqual([['Vencida', 'OVERDUE']])
    const pend = await listPayments(admin, { tab: 'all', status: 'PENDING' }, null, NOW)
    expect(pend.rows.map((x) => x.businessName).sort()).toEqual(['Em Dia', 'Vence Logo'])
    const ove = await listPayments(admin, { tab: 'all', status: 'OVERDUE' }, null, NOW)
    expect(ove.rows.map((x) => x.businessName)).toEqual(['Vencida'])
  })

  test('filtro de forma lê a forma da mensalidade (Boleto com Pix grava o mês como BOLETO)', async () => {
    const comBoletoPix = await loja('Boleto Pix', { meses: [{ due: '2027-03-20' }] })
    await prisma.billingSubscription.updateMany({ where: { businessId: comBoletoPix.id }, data: { method: 'PIX_BOLETO' } })
    await prisma.billingPayment.updateMany({ where: { businessId: comBoletoPix.id }, data: { billingType: 'BOLETO' } })
    const names = async (f: Parameters<typeof listPayments>[1]) => (await listPayments(admin, f, null, NOW)).rows.map((x) => x.businessName).sort()
    expect(await names({ tab: 'all', method: 'PIX_BOLETO' })).toEqual(['Boleto Pix'])
    expect(await names({ tab: 'all', method: 'BOLETO' })).toEqual([])
    expect(await names({ tab: 'all', method: 'PIX' })).toEqual([])
  })

  test('filtros: busca, forma, intervalo, kpi e aba paga; arquivada nunca aparece', async () => {
    await cena()
    await loja('Paga', { owner: { name: 'Carlos Dias', phone: null }, meses: [{ due: '2027-03-05', status: 'RECEIVED', paidAt: new Date('2027-03-05T15:00:00Z') }] })
    const names = async (f: Parameters<typeof listPayments>[1]) => (await listPayments(admin, f, null, NOW)).rows.map((x) => x.businessName).sort()
    expect(await names({ tab: 'all' })).not.toContain('Arquivada')
    expect(await names({ tab: 'all', search: 'carlos' })).toEqual(['Paga'])
    expect(await names({ tab: 'all', search: 'vence' })).toEqual(['Vence Logo'])
    expect(await names({ tab: 'all', method: 'BOLETO' })).toEqual([])
    expect(await names({ tab: 'all', dueFrom: '2027-03-10', dueTo: '2027-03-31' })).toEqual(['Vence Logo'])
    expect(await names({ tab: 'all', kpi: 'received' })).toEqual(['Paga'])
    expect(await names({ tab: 'all', kpi: 'toReceive' })).toEqual(['Vence Logo'])
    expect(await names({ tab: 'paid' })).toEqual(['Paga'])
    expect(await names({ tab: 'payable' })).toEqual(['Vence Logo', 'Vencida'])
    expect((await domainError(listPayments(admin, { tab: 'all', dueFrom: '2027-99-01' }, null, NOW))).code).toBe('validation')
  })

  test('kpi overdue traz só o vencido; kpi next7 só o que vence em até 7 dias', async () => {
    await cena()
    const ven = await listPayments(admin, { tab: 'all', kpi: 'overdue' }, null, NOW)
    expect(ven.rows.map((r) => r.businessName)).toEqual(['Vencida'])
    const prox = await listPayments(admin, { tab: 'all', kpi: 'next7' }, null, NOW)
    expect(prox.rows.map((r) => r.businessName)).toEqual(['Vence Logo'])
  })

  test('linha traz mês, dono e o último aviso marcado', async () => {
    const c = await cena()
    const p = await prisma.billingPayment.findFirstOrThrow({ where: { businessId: c.venceLogo.id } })
    await prisma.billingReminder.create({ data: { paymentId: p.id, businessId: c.venceLogo.id, step: 'BEFORE', status: 'SENT' } })
    const row = (await listPayments(admin, { tab: 'all', search: 'Vence Logo' }, null, NOW)).rows[0]
    expect(row).toMatchObject({ businessName: 'Vence Logo', ownerName: 'Bia Lima', month: 'mar/2027', valueCents: 9900, method: 'PIX' })
    expect(row?.lastReminder?.step).toBe('BEFORE')
  })
})

describe('billingSituations', () => {
  test('em dia, vence em X dias, vencida há X dias e sem cobrança', async () => {
    const c = await cena()
    const sem = await loja('Sem', { sub: null })
    const s = await billingSituations(admin, [c.emDia.id, c.venceLogo.id, c.vencida.id, c.arquivada.id, sem.id, 'lixo'], NOW)
    expect(s[c.emDia.id]).toEqual({ kind: 'ok', days: null })
    expect(s[c.venceLogo.id]).toEqual({ kind: 'due_soon', days: 2 })
    expect(s[c.vencida.id]).toEqual({ kind: 'overdue', days: 12 })
    expect(s[sem.id]).toEqual({ kind: 'none', days: null })
    expect(s.lixo).toBeUndefined()
    expect(await billingSituations(admin, [], NOW)).toEqual({})
  })
})

describe('businessBilling', () => {
  test('mensalidade ativa: meses com ações, próximos avisos, linha do tempo e dono', async () => {
    const c = await cena()
    await prisma.business.update({ where: { id: c.venceLogo.id }, data: { document: '12345678909' } })
    await prisma.billingSettings.update({ where: { id: 1 }, data: { apiKeyEnc: 'x', defaultValueCents: 9900, defaultDueDay: 10, defaultMethod: 'PIX' } })
    await prisma.auditLog.create({ data: { businessId: c.venceLogo.id, actorType: 'PLATFORM_ADMIN', actorName: 'Rayhan', action: 'billing.reminder_sent', metadata: { step: 'BEFORE' } } })
    await prisma.billingSubscription.updateMany({ where: { businessId: c.venceLogo.id }, data: { fineBp: 200, interestMonthBp: 100 } })
    const b = await businessBilling(admin, c.venceLogo.id, NOW)
    expect(b.settingsConnected).toBe(true)
    expect(b.subscription).toMatchObject({ status: 'ACTIVE', valueCents: 9900, dueDay: 10, method: 'PIX', fineBp: 200, interestMonthBp: 100, remindersPaused: false })
    expect(b.publicUrl).toContain('/pagar/token')
    expect(b.situation).toEqual({ kind: 'due_soon', days: 2 })
    expect(b.payments).toHaveLength(1)
    expect(b.payments[0]).toMatchObject({ month: 'mar/2027', actions: ['edit', 'cash', 'cancel'], upcoming: false, version: 1 })
    expect(b.upcomingReminders.map((r) => r.step)).toEqual(['DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3'])
    expect(b.timeline.map((t) => t.label)).toContain('Aviso marcado como enviado (lembrete antes) por Rayhan')
    expect(b.timeline.map((t) => t.label)).toContain('Mês de mar/2027 gerado')
    expect(b.owner).toEqual({ name: 'Bia Lima', email: expect.any(String), phone: '5511922220000' })
    expect(b.document).toBe('12345678909')
    expect(b.businessVersion).toBe(1)
    expect(b.defaults).toEqual({ valueCents: 9900, dueDay: 10, method: 'PIX' })
    expect(b.alertCancelFailed).toBe(false)
    expect(b.paidWhileSuspended).toBe(false)
  })

  test('ações por status, próxima mensalidade e loja suspensa que pagou', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Suspensa', {
      status: 'SUSPENDED',
      meses: [{ due: '2027-02-10', status: 'RECEIVED' }, { due: '2027-01-10', status: 'RECEIVED_IN_CASH' }, { due: '2026-12-10', status: 'CANCELED' }, { due: '2027-04-10' }],
    })
    const b = await businessBilling(admin, l.id, NOW)
    const by = (due: string) => b.payments.find((p) => p.dueDate === due)
    expect(by('2027-02-10')?.actions).toEqual(['refund'])
    expect(by('2027-01-10')?.actions).toEqual(['undoCash'])
    expect(by('2026-12-10')?.actions).toEqual(['restore'])
    expect(by('2027-04-10')).toMatchObject({ upcoming: true, actions: ['edit', 'cash', 'cancel'] })
    expect(b.paidWhileSuspended).toBe(true)
    expect(b.upcomingReminders).toEqual([])
  })

  test('linha do tempo traz eventos do Asaas da loja (pelo mês e pela assinatura), com rótulo; de outra loja, não', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const a = await loja('Loja A', { meses: [{ due: '2027-03-17' }] })
    const b = await loja('Loja B', { meses: [{ due: '2027-03-17' }] })
    const pa = await prisma.billingPayment.findFirstOrThrow({ where: { businessId: a.id } })
    const pb = await prisma.billingPayment.findFirstOrThrow({ where: { businessId: b.id } })
    await prisma.billingSubscription.updateMany({ where: { businessId: a.id }, data: { asaasSubscriptionId: 'sub_a' } })
    const ev = (eventId: string, type: string, payload: object, receivedAt: string, source: 'WEBHOOK' | 'SYNTHETIC' = 'WEBHOOK') =>
      prisma.billingEvent.create({ data: { eventId, type, payload, receivedAt: new Date(receivedAt), source } })
    await ev('e1', 'PAYMENT_RECEIVED', { event: 'PAYMENT_RECEIVED', payment: { id: pa.asaasPaymentId } }, '2027-03-14T10:00:00Z')
    await ev('e2', 'PAYMENT_OVERDUE', { event: 'PAYMENT_OVERDUE', payment: { id: pb.asaasPaymentId } }, '2027-03-14T11:00:00Z')
    await ev('e3', 'SUBSCRIPTION_UPDATED', { event: 'SUBSCRIPTION_UPDATED', subscription: { id: 'sub_a' } }, '2027-03-14T12:00:00Z')
    await ev('synthetic:1', 'PAYMENT_UPDATED', { event: 'PAYMENT_UPDATED', payment: { id: pa.asaasPaymentId } }, '2027-03-14T13:00:00Z', 'SYNTHETIC')
    await ev('e5', 'PAYMENT_XYZ', { event: 'PAYMENT_XYZ', payment: { id: pa.asaasPaymentId } }, '2027-03-14T14:00:00Z')
    const labels = (await businessBilling(admin, a.id, NOW)).timeline.map((t) => t.label)
    expect(labels).toContain('Asaas: pagamento recebido')
    expect(labels).toContain('Asaas: assinatura atualizada')
    expect(labels).toContain('Asaas: pagamento atualizado')
    expect(labels).toContain('Asaas: PAYMENT_XYZ')
    expect(labels).not.toContain('Asaas: pagamento vencido')
  })

  test('suspensa que só tem assinatura cancelada não é "pagou, pode reativar"', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Cancelada', { status: 'SUSPENDED', sub: 'CANCELED', meses: [{ due: '2027-02-10', status: 'RECEIVED' }] })
    expect((await businessBilling(admin, l.id, NOW)).paidWhileSuspended).toBe(false)
    expect(await paidWhileSuspendedFor(admin, l.id, NOW)).toBe(false)
    expect((await suspensionReview(admin, NOW)).paidSuspended).toEqual([])
  })

  test('paidWhileSuspendedFor: suspensa com assinatura ativa e nada vencido; vencido, ativa ou sem assinatura não', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const paga = await loja('Paga', { status: 'SUSPENDED', meses: [{ due: '2027-02-10', status: 'RECEIVED' }] })
    const devendo = await loja('Devendo', { status: 'SUSPENDED', meses: [{ due: '2027-03-10' }] })
    const ativa = await loja('Ativa', { meses: [{ due: '2027-02-10', status: 'RECEIVED' }] })
    const sem = await loja('Sem', { status: 'SUSPENDED', sub: null })
    expect(await paidWhileSuspendedFor(admin, paga.id, NOW)).toBe(true)
    expect(await paidWhileSuspendedFor(admin, devendo.id, NOW)).toBe(false)
    expect(await paidWhileSuspendedFor(admin, ativa.id, NOW)).toBe(false)
    expect(await paidWhileSuspendedFor(admin, sem.id, NOW)).toBe(false)
    expect(await paidWhileSuspendedFor(admin, '00000000-0000-4000-8000-000000000000', NOW)).toBe(false)
    expect((await businessBilling(admin, paga.id, NOW)).paidWhileSuspended).toBe(true)
  })

  test('situação e "pagou suspensa" vêm do banco, mesmo com mais de 120 meses', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Histórica', { status: 'SUSPENDED', meses: [] })
    const sub = await prisma.billingSubscription.findFirstOrThrow({ where: { businessId: l.id } })
    const meses = Array.from({ length: 124 }, (_, i) => {
      const d = new Date(Date.UTC(2016, 11 + i, 10))
      const due = d.toISOString().slice(0, 10)
      return { businessId: l.id, subscriptionId: sub.id, asaasPaymentId: `hist_${i}`, dueDate: localToDbDate(due), originalDueDate: localToDbDate(due), valueCents: 1000, status: (i === 0 ? 'OVERDUE' : 'RECEIVED') as BillingPaymentStatus, billingType: 'PIX' as const }
    })
    await prisma.billingPayment.createMany({ data: meses })
    const b = await businessBilling(admin, l.id, NOW)
    expect(b.payments).toHaveLength(120)
    expect(b.situation.kind).toBe('overdue')
    expect(b.paidWhileSuspended).toBe(false)
  })

  test('loja arquivada ainda abre a aba; falha ao cancelar acende o alerta', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Velha', { status: 'ARCHIVED', sub: 'CANCEL_FAILED', meses: [{ due: '2027-02-03' }] })
    const b = await businessBilling(admin, l.id, NOW)
    expect(b.alertCancelFailed).toBe(true)
    expect(b.payments).toHaveLength(1)
    expect(b.situation.kind).toBe('overdue')
  })

  test('sem mensalidade e conta inexistente', async () => {
    await prisma.billingSettings.create({ data: { id: 1 } })
    const l = await loja('Nova', { sub: null })
    const b = await businessBilling(admin, l.id, NOW)
    expect(b).toMatchObject({ subscription: null, publicUrl: null, payments: [], settingsConnected: false, situation: { kind: 'none' }, document: null })
    expect((await domainError(businessBilling(admin, '00000000-0000-4000-8000-000000000000', NOW))).code).toBe('not_found')
    expect((await domainError(businessBilling(admin, 'x', NOW))).code).toBe('not_found')
  })
})

describe('billingOverview e billingAlert', () => {
  test('contadores do menu', async () => {
    await cena()
    await loja('Pagou Hoje', { meses: [{ due: '2027-03-15', status: 'RECEIVED', paidAt: new Date('2027-03-15T11:00:00Z') }] })
    const o = await billingOverview(admin, NOW)
    expect(o).toEqual({ queueCount: 3, reviewCount: 1, paidToday: 1, overdueToday: 1 })
  })

  test('billingAlert só devolve INTERRUPTED e ERROR', async () => {
    expect(await billingAlert()).toBeNull()
    await prisma.billingSettings.create({ data: { id: 1, webhookStatus: 'ACTIVE' } })
    expect(await billingAlert()).toBeNull()
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'INTERRUPTED' } })
    expect(await billingAlert()).toBe('INTERRUPTED')
    await prisma.billingSettings.update({ where: { id: 1 }, data: { webhookStatus: 'ERROR' } })
    expect(await billingAlert()).toBe('ERROR')
  })
})
