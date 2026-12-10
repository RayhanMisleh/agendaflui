import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { prisma } from '@/server/db/client'
import { checkPublicPayment, recordPublicView, resolvePublicPage, type PublicPage } from '@/server/domain/platform/billing/public-page'
import { IntegrationError, setIntegrationsForTests } from '@/server/integrations'
import { localToDbDate } from '@/server/time'
import { resetDb } from '../setup/db'
import { cenaCobranca, type CenaCobranca } from '../setup/billing'
import { makeBusiness, makeUser } from '../setup/factories'

const NOW = new Date('2026-12-07T15:00:00Z')
const INDISPONIVEL = { state: 'indisponivel' }

let c: CenaCobranca
let token: string

const chamadas = (op: string) => c.fake.calls.filter((x) => x.op === op)
const pagar = (p: PublicPage) => {
  if (p.state !== 'pagar') throw new Error(`esperava pagar, veio ${p.state}`)
  return p
}
const mes = (id = c.paymentId) => prisma.billingPayment.findUniqueOrThrow({ where: { id } })

async function outroMes(due: string, o: { status?: 'PENDING' | 'RECEIVED'; paidAt?: Date } = {}) {
  const asaas = c.fake.addSubscriptionPayment(c.asaasSubscriptionId, due)
  return prisma.billingPayment.create({
    data: {
      businessId: c.business.id,
      subscriptionId: c.subscriptionId,
      asaasPaymentId: asaas.id,
      dueDate: localToDbDate(due),
      originalDueDate: localToDbDate(due),
      valueCents: 9900,
      status: o.status ?? 'PENDING',
      billingType: 'PIX',
      ...(o.paidAt ? { paidAt: o.paidAt } : {}),
    },
  })
}

beforeEach(async () => {
  await resetDb()
  c = await cenaCobranca()
  token = c.business.id.replaceAll('-', '')
  const dono = await makeUser({ name: 'Maria Souza', email: 'maria.dona@exemplo.test', phone: '5511987654321' })
  await prisma.membership.create({ data: { businessId: c.business.id, userId: dono.id, role: 'OWNER' } })
})

afterEach(() => {
  vi.restoreAllMocks()
  setIntegrationsForTests(null)
})

describe('estados e indisponível', () => {
  test('token desconhecido, loja arquivada e loja sem assinatura dão a mesma resposta', async () => {
    const desconhecido = await resolvePublicPage('a'.repeat(32), NOW)
    await prisma.business.update({ where: { id: c.business.id }, data: { status: 'ARCHIVED' } })
    const arquivada = await resolvePublicPage(token, NOW)
    const semAssinatura = await makeBusiness()
    await prisma.billingCustomer.create({
      data: { businessId: semAssinatura.id, environment: 'SANDBOX', asaasCustomerId: 'cus_sem_assinatura', document: '12345678909', publicToken: 'b'.repeat(32) },
    })
    const sem = await resolvePublicPage('b'.repeat(32), NOW)
    expect(desconhecido).toEqual(INDISPONIVEL)
    expect(arquivada).toEqual(INDISPONIVEL)
    expect(sem).toEqual(INDISPONIVEL)
  })

  test('token malformado responde indisponível sem consultar o banco', async () => {
    const espiao = vi.spyOn(prisma.billingCustomer, 'findUnique')
    for (const ruim of ['../x', '', 'A'.repeat(32), 'a'.repeat(31), 'g'.repeat(32), `${'a'.repeat(32)}\n`]) {
      expect(await resolvePublicPage(ruim, NOW)).toEqual(INDISPONIVEL)
    }
    expect(espiao).not.toHaveBeenCalled()
  })

  test('mês a pagar: destaque com nome da loja, primeiro nome do dono, valor e vencimento', async () => {
    const p = pagar(await resolvePublicPage(token, NOW))
    expect(p.businessName).toBe(c.business.name)
    expect(p.ownerFirstName).toBe('Maria')
    expect(p.main).toMatchObject({ paymentId: c.paymentId, valueCents: 9900, dueDate: '2026-12-10', daysOverdue: 0, hasPix: true, hasBoleto: false, unavailable: false })
    expect(p.main.pixPayload).toContain('fake')
    expect(p.main.pixQrSvg).toContain('<svg')
    expect(p.others).toEqual([])
  })

  test('o mês leva o nome do vencimento original, o mesmo do painel e da mensagem', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { originalDueDate: localToDbDate('2026-11-28'), dueDate: localToDbDate('2026-12-08') } })
    expect(pagar(await resolvePublicPage(token, NOW)).main.month).toBe('nov/2026')
  })

  test('a janela "a pagar" manda: mês fora dela fica em dia, dentro dela abre', async () => {
    await prisma.billingSettings.update({ where: { id: 1 }, data: { payableWindowDays: 2 } })
    // Vence em 3 dias e a janela é de 2.
    expect((await resolvePublicPage(token, NOW)).state).toBe('em_dia')
    await prisma.billingSettings.update({ where: { id: 1 }, data: { payableWindowDays: 3 } })
    expect(pagar(await resolvePublicPage(token, NOW)).main.paymentId).toBe(c.paymentId)
  })

  test('anuidade e cartão: a tela leva yearly e o link da fatura quando o plano aceita cartão', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { method: 'PIX_CARD', cycle: 'YEARLY' } })
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { invoiceUrl: 'https://asaas.fake/i/abc' } })
    const p = pagar(await resolvePublicPage(token, NOW))
    expect(p.main).toMatchObject({ yearly: true, hasCard: true, hasPix: true, hasBoleto: false, unavailable: false })
    expect(p.main.cardUrl).toBe('https://asaas.fake/i/abc')
  })

  test('só cartão: sem Pix nem boleto, e sem a fatura a tela pede para tentar de novo', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { method: 'CREDIT_CARD' } })
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { invoiceUrl: 'https://asaas.fake/i/abc' } })
    const com = pagar(await resolvePublicPage(token, NOW))
    expect(com.main).toMatchObject({ yearly: false, hasCard: true, hasPix: false, hasBoleto: false, unavailable: false })
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { invoiceUrl: null } })
    c.fake.setPayment(c.asaasPaymentId, { invoiceUrl: null })
    const sem = pagar(await resolvePublicPage(token, NOW))
    expect(sem.main).toMatchObject({ hasCard: false, cardUrl: null })
    expect(sem.main.unavailable).toBe(true)
  })

  test('só cartão sem a fatura gravada: a página relê o mês no Asaas e acha a fatura', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { method: 'CREDIT_CARD' } })
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { invoiceUrl: null } })
    const p = pagar(await resolvePublicPage(token, NOW))
    expect(p.main).toMatchObject({ hasCard: true, unavailable: false })
    expect(p.main.cardUrl).toContain('https://asaas.fake/i/')
  })

  test('mês em análise de risco: estado próprio, sem Pix nem cartão, e "Já paguei" confere o mês', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status: 'IN_ANALYSIS' } })
    c.fake.setPayment(c.asaasPaymentId, { status: 'AWAITING_RISK_ANALYSIS' })
    const page = await resolvePublicPage(token, NOW)
    expect(page).toEqual({ state: 'em_analise', businessName: c.business.name, paymentId: c.paymentId, month: 'dez/2026', valueCents: 9900, yearly: false })
    expect((await checkPublicPayment(token, NOW)).state).toBe('em_analise')
    expect(chamadas('getPix')).toHaveLength(0)
  })

  test('cobrança antiga sem plano continua abrindo (Pix, mensal)', async () => {
    const sub = await prisma.billingSubscription.findUniqueOrThrow({ where: { id: c.subscriptionId } })
    expect(sub.planId).toBeNull()
    expect(pagar(await resolvePublicPage(token, NOW)).main).toMatchObject({ yearly: false, hasCard: false, hasPix: true })
  })

  test('vencido há 3 dias com multa configurada', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { fineBp: 200, interestMonthBp: 100 } })
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { dueDate: localToDbDate('2026-12-04'), status: 'OVERDUE' } })
    const p = pagar(await resolvePublicPage(token, NOW))
    expect(p.main.daysOverdue).toBe(3)
    expect(p.main.fineInterestText).toContain('multa de 2%')
    expect(p.main.fineInterestText).toContain('juros de 1% ao mês')
  })

  test('o mais antigo fica em destaque e os outros a pagar vêm abaixo; o fora da janela não entra', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { dueDate: localToDbDate('2026-11-10'), status: 'OVERDUE' } })
    const dez = await outroMes('2026-12-10')
    await outroMes('2027-01-10')
    const p = pagar(await resolvePublicPage(token, NOW))
    expect(p.main.paymentId).toBe(c.paymentId)
    expect(p.others.map((o) => o.paymentId)).toEqual([dez.id])
    expect(p.others[0]?.pixPayload).toBeNull()
  })

  test('só mês futuro além da janela: em dia, com a próxima data', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { dueDate: localToDbDate('2026-12-30') } })
    expect(await resolvePublicPage(token, NOW)).toEqual({ state: 'em_dia', businessName: c.business.name, nextDueDate: '2026-12-30', nextPaymentId: c.paymentId, trial: null })
  })

  test('nada em aberto nem pago recente: em dia sem próxima data', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status: 'RECEIVED', paidAt: new Date('2026-11-20T12:00:00Z') } })
    expect(await resolvePublicPage(token, NOW)).toEqual({ state: 'em_dia', businessName: c.business.name, nextDueDate: null, nextPaymentId: null, trial: null })
  })

  test('pago há 2 dias e nada a pagar: pago', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status: 'RECEIVED', paidAt: new Date('2026-12-05T15:00:00Z') } })
    expect(await resolvePublicPage(token, NOW)).toEqual({ state: 'pago', businessName: c.business.name, valueCents: 9900, paidDay: '2026-12-05' })
  })

  test('pagar o próximo adiantado: o mês escolhido vira o destaque', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { dueDate: localToDbDate('2026-12-30') } })
    const p = pagar(await resolvePublicPage(token, NOW, { paymentId: c.paymentId }))
    expect(p.main.paymentId).toBe(c.paymentId)
    expect(p.others).toEqual([])
    expect((await resolvePublicPage(token, NOW, { paymentId: 'nao-e-um-mes' })).state).toBe('em_dia')
  })
})

describe('PIX e boleto', () => {
  test('conta sem chave PIX: só o boleto', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { method: 'PIX_BOLETO' } })
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { billingType: 'BOLETO', bankSlipUrl: 'https://asaas.fake/b/1' } })
    c.fake.setPayment(c.asaasPaymentId, { billingType: 'BOLETO' })
    c.fake.account.pixKeyOk = false
    const { main } = pagar(await resolvePublicPage(token, NOW))
    expect(main.hasPix).toBe(false)
    expect(main.pixPayload).toBeNull()
    expect(main.hasBoleto).toBe(true)
    expect(main.identificationField).toContain('00190')
    expect(main.bankSlipUrl).toBe('https://asaas.fake/b/1')
  })

  test('Asaas fora do ar: mantém valor e vencimento e marca indisponível', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { method: 'BOLETO' } })
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { billingType: 'BOLETO' } })
    c.fake.setPayment(c.asaasPaymentId, { billingType: 'BOLETO' })
    c.fake.failNext('getIdentificationField', new IntegrationError('unavailable', 'fora do ar'))
    const { main } = pagar(await resolvePublicPage(token, NOW))
    expect(main).toMatchObject({ unavailable: true, valueCents: 9900, dueDate: '2026-12-10', identificationField: null })
  })

  test('PIX guardado sem validade conhecida é buscado de novo', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { pixPayload: 'antigo', pixExpiresAt: null } })
    const { main } = pagar(await resolvePublicPage(token, NOW))
    expect(chamadas('getPix')).toHaveLength(1)
    expect(main.pixPayload).toContain('fake')
    expect((await mes()).pixExpiresAt).not.toBeNull()
  })

  test('sem código disponível (null): não pergunta ao Asaas de novo a cada leitura', async () => {
    await prisma.billingSubscription.update({ where: { id: c.subscriptionId }, data: { method: 'PIX' } })
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { billingType: 'BOLETO' } })
    c.fake.setPayment(c.asaasPaymentId, { billingType: 'BOLETO' })
    c.fake.account.pixKeyOk = false
    const a = pagar(await resolvePublicPage(token, NOW)).main
    await resolvePublicPage(token, NOW)
    expect(chamadas('getPix')).toHaveLength(1)
    expect(a.hasPix).toBe(true)
    expect(a.pixPayload).toBeNull()
    expect(a.unavailable).toBe(false)
    const depois = new Date(NOW.getTime() + 6 * 60_000)
    await resolvePublicPage(token, depois)
    expect(chamadas('getPix')).toHaveLength(2)
  })

  test('PIX fora do ar: indisponível, sem código, e não grava nada', async () => {
    c.fake.failNext('getPix', 'no_response')
    const { main } = pagar(await resolvePublicPage(token, NOW))
    expect(main).toMatchObject({ unavailable: true, hasPix: true, pixPayload: null, pixQrSvg: null })
    expect((await mes()).pixPayload).toBeNull()
  })

  test('o PIX buscado fica guardado e só é buscado de novo quando expira', async () => {
    await resolvePublicPage(token, NOW)
    await resolvePublicPage(token, NOW)
    expect(chamadas('getPix')).toHaveLength(1)
    expect((await mes()).pixPayload).toContain('fake')
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { pixExpiresAt: new Date('2026-12-07T14:00:00Z') } })
    await resolvePublicPage(token, NOW)
    expect(chamadas('getPix')).toHaveLength(2)
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { pixExpiresAt: new Date('2026-12-08T14:00:00Z') } })
    await resolvePublicPage(token, NOW)
    expect(chamadas('getPix')).toHaveLength(2)
  })
})

describe('visualização, conferência e privacidade', () => {
  test('resolver não grava viewedAt; recordPublicView grava só para mês do token e em aberto', async () => {
    await resolvePublicPage(token, NOW)
    expect((await mes()).viewedAt).toBeNull()
    const outra = await cenaOutraLoja()
    await recordPublicView(token, outra.paymentId, NOW)
    expect((await mes(outra.paymentId)).viewedAt).toBeNull()
    await recordPublicView(token, 'lixo', NOW)
    await recordPublicView(token, c.paymentId, NOW)
    expect((await mes()).viewedAt).toEqual(NOW)
    const depois = new Date('2026-12-07T16:00:00Z')
    await recordPublicView(token, c.paymentId, depois)
    expect((await mes()).viewedAt).toEqual(NOW)
  })

  test('mês já pago não registra visualização', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { status: 'RECEIVED', paidAt: NOW } })
    await recordPublicView(token, c.paymentId, NOW)
    expect((await mes()).viewedAt).toBeNull()
  })

  test('checkPublicPayment: o Asaas já recebeu, a página vira pago', async () => {
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED', paidDate: '2026-12-07' })
    const p = await checkPublicPayment(token, NOW)
    expect(p).toEqual({ state: 'pago', businessName: c.business.name, valueCents: 9900, paidDay: '2026-12-07' })
    expect((await mes()).status).toBe('RECEIVED')
  })

  test('checkPublicPayment: ainda pendente ou Asaas fora do ar mantém a página', async () => {
    expect((await checkPublicPayment(token, NOW)).state).toBe('pagar')
    c.fake.failNext('getPayment', new IntegrationError('unavailable', 'fora do ar'))
    expect((await checkPublicPayment(token, NOW)).state).toBe('pagar')
    expect(await checkPublicPayment('lixo', NOW)).toEqual(INDISPONIVEL)
  })

  test('checkPublicPayment com o mês adiantado em foco: o Asaas recebeu, a página vira pago', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { dueDate: localToDbDate('2026-12-30') } })
    expect(pagar(await resolvePublicPage(token, NOW, { paymentId: c.paymentId })).main.paymentId).toBe(c.paymentId)
    c.fake.setPayment(c.asaasPaymentId, { status: 'RECEIVED', paidDate: '2026-12-07' })
    const p = await checkPublicPayment(token, NOW, { paymentId: c.paymentId })
    expect(p).toEqual({ state: 'pago', businessName: c.business.name, valueCents: 9900, paidDay: '2026-12-07' })
  })

  test('checkPublicPayment com o mês em foco ainda pendente mantém o foco', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { dueDate: localToDbDate('2026-12-30') } })
    const p = await checkPublicPayment(token, NOW, { paymentId: c.paymentId })
    expect(pagar(p).main.paymentId).toBe(c.paymentId)
    expect(chamadas('getPayment')).toHaveLength(1)
  })

  test('checkPublicPayment ignora mês de outra loja ou malformado', async () => {
    await prisma.billingPayment.update({ where: { id: c.paymentId }, data: { dueDate: localToDbDate('2026-12-30') } })
    const outra = await cenaOutraLoja()
    const antes = await mes(outra.paymentId)
    for (const id of [outra.paymentId, 'lixo']) expect((await checkPublicPayment(token, NOW, { paymentId: id })).state).toBe('em_dia')
    expect(c.fake.calls.filter((x) => JSON.stringify(x).includes('pay_outra'))).toEqual([])
    expect(await mes(outra.paymentId)).toEqual(antes)
  })

  test('a página não traz e-mail, telefone nem documento', async () => {
    await prisma.business.update({ where: { id: c.business.id }, data: { phone: '5511912345678' } })
    const texto = JSON.stringify(await resolvePublicPage(token, NOW))
    for (const segredo of ['maria.dona@exemplo.test', '5511987654321', '5511912345678', '12345678909']) expect(texto).not.toContain(segredo)
  })
})

async function cenaOutraLoja(): Promise<{ paymentId: string }> {
  const loja = await makeBusiness()
  const sub = await prisma.billingSubscription.create({
    data: { businessId: loja.id, status: 'ACTIVE', valueCents: 5000, firstDueDate: localToDbDate('2026-12-10'), method: 'PIX', asaasSubscriptionId: 'sub_outra' },
  })
  const pay = await prisma.billingPayment.create({
    data: { businessId: loja.id, subscriptionId: sub.id, asaasPaymentId: 'pay_outra', dueDate: localToDbDate('2026-12-10'), originalDueDate: localToDbDate('2026-12-10'), valueCents: 5000, status: 'PENDING', billingType: 'PIX' },
  })
  return { paymentId: pay.id }
}
