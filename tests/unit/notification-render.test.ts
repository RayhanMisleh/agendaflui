import type { NotificationKind } from '@/server/db/generated/client'
import { areaLink } from '@/server/area-links'
import { formatBrl, renderNotification } from '@/server/notifications/render'
import { INICIO, loaded } from '../setup/notification'

const KINDS: NotificationKind[] = [
  'APPOINTMENT_REQUESTED', 'APPOINTMENT_CONFIRMED', 'APPOINTMENT_CANCELED', 'APPOINTMENT_RESCHEDULED',
  'APPOINTMENT_REMINDER_24H', 'APPOINTMENT_REMINDER_1H', 'APPOINTMENT_COMPLETED', 'PROFESSIONAL_FREE_EARLY',
  'STAFF_NEW_APPOINTMENT', 'STAFF_APPOINTMENT_CANCELED', 'STAFF_APPOINTMENT_RESCHEDULED',
]
const STAFF = new Set<NotificationKind>(['STAFF_NEW_APPOINTMENT', 'STAFF_APPOINTMENT_CANCELED', 'STAFF_APPOINTMENT_RESCHEDULED'])

function one(kind: NotificationKind) {
  const staff = STAFF.has(kind)
  return loaded({
    kind,
    ...(staff ? { recipient: { kind: 'member' as const, id: 'm-1' } } : {}),
    appointment: { status: kind === 'APPOINTMENT_CANCELED' || kind === 'STAFF_APPOINTMENT_CANCELED' ? 'CANCELED' : 'CONFIRMED' },
    payload: { startsAt: INICIO.toISOString(), previousStartsAt: '2026-11-15T19:00:00.000Z', reason: null, audience: null },
  })
}

describe('renderNotification', () => {
  test.each(KINDS)('%s: assunto, texto e HTML sem sobras de modelo, na hora de Manaus', (kind) => {
    const r = renderNotification(one(kind))
    for (const t of [r.email.subject, r.email.text, r.email.html]) {
      expect(t).not.toContain('undefined')
      expect(t).not.toContain('null')
      expect(t).not.toMatch(/\{|\}/)
    }
    expect(r.email.subject.length).toBeGreaterThan(5)
    expect(r.email.subject).not.toMatch(/[\r\n]/)
    expect(r.email.text).toContain('Tosa & Cia')
    expect(r.email.text).toMatch(/16\/11\/2026|15\/11\/2026/)
    expect(r.email.text).toContain('15:00')
    expect(r.email.text).not.toContain('19:00')
    expect(r.email.html).toContain('lang="pt-BR"')
    expect(r.email.html).not.toMatch(/<img/)
  })

  test('confirmado: serviços, profissional, total em reais, prazo e nome do negócio', () => {
    const r = renderNotification(one('APPOINTMENT_CONFIRMED'))
    expect(r.email.subject).toBe('Agendamento confirmado: Banho e Tosa em 16/11/2026 às 15:00')
    expect(r.email.text).toContain('Profissional: Ana')
    expect(r.email.text).toContain('Banho')
    expect(r.email.text).toContain('R$ 123,45')
    // 15:00 menos o prazo de 120 min
    expect(r.email.text).toContain('13:00')
    expect(r.email.text).toContain('Olá, Maria Souza.')
  })

  test('o cliente recebe o atalho do horário; a equipe, o da agenda; o pet aparece quando existe', () => {
    const c = renderNotification(one('APPOINTMENT_CONFIRMED'))
    expect(c.email.text).toMatch(/\/tosa-e-cia\/horarios\/a-1/)
    expect(c.email.text).not.toContain('Pet:')
    const x = renderNotification(one('APPOINTMENT_CANCELED'))
    expect(x.email.text).toMatch(/\/tosa-e-cia\/servicos\n/)
    const s = renderNotification(loaded({ kind: 'STAFF_NEW_APPOINTMENT', recipient: { kind: 'member', id: 'm-1' }, appointment: { petLabel: 'Rex (Cão médio)' } }))
    expect(s.email.text).toContain('/painel/agenda')
    expect(s.email.text).toContain('Pet: Rex (Cão médio)')
  })

  test('com unidade, o aviso traz o nome e o endereço dela; sem, nada', () => {
    const com = renderNotification(loaded({ kind: 'APPOINTMENT_CONFIRMED', appointment: { unit: { name: 'Batel', address: 'Rua A, 10, Curitiba - PR' } } }))
    expect(com.email.text).toContain('Unidade: Batel · Rua A, 10, Curitiba - PR')
    expect(renderNotification(one('APPOINTMENT_CONFIRMED')).email.text).not.toContain('Unidade:')
  })

  test('todo href do HTML começa no endereço do app, em todos os tipos de aviso', () => {
    const origem = new URL(areaLink('app', '/')).origin
    for (const kind of KINDS) {
      const hrefs = [...renderNotification(one(kind)).email.html.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? '')
      for (const h of hrefs) expect(h.startsWith(`${origem}/`), `${kind}: ${h}`).toBe(true)
    }
    const s = renderNotification(loaded({ kind: 'STAFF_NEW_APPOINTMENT', recipient: { kind: 'member', id: 'm-1' } }))
    expect(s.email.html).toMatch(/href="/)
  })

  test('endereço digitado por pessoas (nomes, pet, serviço, motivo) vira texto no HTML, nunca link', () => {
    const origem = new URL(areaLink('app', '/')).origin
    const u = 'https://golpe.test/entrar?x=1'
    for (const kind of ['APPOINTMENT_CANCELED', 'STAFF_NEW_APPOINTMENT'] as const) {
      const n = loaded({
        kind,
        ...(kind === 'STAFF_NEW_APPOINTMENT' ? { recipient: { kind: 'member' as const, id: 'm-1', name: u } } : { recipient: { name: u } }),
        business: { name: `Loja ${u}` },
        appointment: { status: kind === 'APPOINTMENT_CANCELED' ? 'CANCELED' : 'CONFIRMED', professionalName: u, customerName: u, services: [u], cancelReason: u, petLabel: u },
      })
      const html = renderNotification(n).email.html
      expect(html).toContain('golpe.test')
      const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? '')
      for (const h of hrefs) {
        expect(h, kind).not.toContain('golpe.test')
        expect(h.startsWith(`${origem}/`), `${kind}: ${h}`).toBe(true)
      }
      expect(html).not.toMatch(/<a\b[^>]*>[^<]*golpe\.test/)
    }
  })

  test('pendente de aprovação: avisa que o negócio ainda vai confirmar', () => {
    const r = renderNotification(one('APPOINTMENT_REQUESTED'))
    expect(r.email.subject).toMatch(/^Pedido de agendamento recebido/)
    expect(r.email.text).toMatch(/confirm/i)
  })

  test('a equipe fala do cliente', () => {
    const r = renderNotification(one('STAFF_NEW_APPOINTMENT'))
    expect(r.email.text).toContain('Cliente: Maria Souza')
    expect(r.email.subject).toMatch(/Novo agendamento/)
  })

  describe('aviso de toda a loja (observador)', () => {
    const STAFF_KINDS: NotificationKind[] = ['STAFF_NEW_APPOINTMENT', 'STAFF_APPOINTMENT_CANCELED', 'STAFF_APPOINTMENT_RESCHEDULED']
    const para = (kind: NotificationKind, audience: string | null) =>
      loaded({
        kind,
        recipient: { kind: 'member', id: 'm-dono' },
        appointment: { status: kind === 'STAFF_APPOINTMENT_CANCELED' ? 'CANCELED' : 'CONFIRMED', cancelReason: kind === 'STAFF_APPOINTMENT_CANCELED' ? 'Cliente desistiu' : null },
        payload: { startsAt: INICIO.toISOString(), previousStartsAt: null, reason: null, audience },
      })

    test.each(STAFF_KINDS)('%s: o e-mail do observador diz de qual profissional é o atendimento', (kind) => {
      const r = renderNotification(para(kind, 'watcher'))
      expect(r.email.text).toContain('Profissional: Ana')
      expect(r.email.text).toContain('Maria Souza')
      expect(r.email.text).toContain('16/11/2026')
      expect(r.email.text).not.toMatch(/undefined|null/)
    })

    test.each(STAFF_KINDS)('%s: o e-mail do próprio profissional continua sem o nome dele', (kind) => {
      const r = renderNotification(para(kind, null))
      expect(r.email.text).not.toContain('Ana')
      expect(r.email.text).toContain('Maria Souza')
    })

    test('o motivo do cancelamento continua no e-mail do observador', () => {
      const r = renderNotification(para('STAFF_APPOINTMENT_CANCELED', 'watcher'))
      expect(r.email.text).toContain('Motivo: Cliente desistiu')
    })
  })

  test('cancelamento pela equipe inclui o motivo', () => {
    const n = loaded({ kind: 'APPOINTMENT_CANCELED', appointment: { status: 'CANCELED', cancelReason: 'Profissional doente' } })
    const r = renderNotification(n)
    expect(r.email.text).toContain('Motivo: Profissional doente')
    expect(r.email.html).toContain('Profissional doente')
  })

  test('cancelamento sem motivo não menciona motivo', () => {
    const r = renderNotification(loaded({ kind: 'APPOINTMENT_CANCELED', appointment: { status: 'CANCELED' } }))
    expect(r.email.text).not.toContain('Motivo')
  })

  test('troca de profissional: texto próprio para o profissional antigo', () => {
    const n = loaded({
      kind: 'STAFF_APPOINTMENT_CANCELED',
      recipient: { kind: 'member', id: 'm-old' },
      payload: { startsAt: INICIO.toISOString(), previousStartsAt: null, reason: 'moved', audience: null },
    })
    const r = renderNotification(n)
    expect(r.email.subject).toMatch(/passou para outro|transferido/i)
    expect(r.email.text).not.toMatch(/cancelou/i)
    expect(r.email.text).toContain('para outro Profissional')
    expect(r.email.subject).toContain('outro Profissional')
  })

  test('remarcação mostra o horário anterior quando o payload o traz', () => {
    const r = renderNotification(one('APPOINTMENT_RESCHEDULED'))
    expect(r.email.text).toContain('15/11/2026 15:00')
  })

  test('escapa HTML de nome da conta, cliente, profissional, serviço e motivo; texto puro fica literal', () => {
    const x = '<script>alert(1)</script>'
    const n = loaded({
      kind: 'APPOINTMENT_CANCELED',
      business: { name: `Tosa ${x}` },
      recipient: { name: x },
      appointment: { status: 'CANCELED', professionalName: x, customerName: x, services: [x], cancelReason: x },
    })
    const r = renderNotification(n)
    expect(r.email.html).not.toContain('<script>')
    expect(r.email.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(r.email.text).toContain(x)
  })

  test('assunto nunca leva quebra de linha, mesmo com nomes maliciosos', () => {
    const n = loaded({ business: { name: 'A\r\nBcc: x@y.z' }, appointment: { services: ['Ba\nnho'] } })
    expect(renderNotification(n).email.subject).not.toMatch(/[\r\n]/)
  })

  test('sem agendamento carregado não há o que escrever', () => {
    expect(() => renderNotification(loaded({ appointment: null }))).toThrow()
  })
})

describe('formatBrl', () => {
  test.each([
    [0, 'R$ 0,00'],
    [5, 'R$ 0,05'],
    [5000, 'R$ 50,00'],
    [123456, 'R$ 1.234,56'],
    [100000000, 'R$ 1.000.000,00'],
  ])('%i centavos', (c, txt) => expect(formatBrl(c)).toBe(txt))
})
