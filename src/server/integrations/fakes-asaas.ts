import { todayIn } from '@/server/time'
import { IntegrationError } from './errors'
import type { AsaasGateway, AsaasPayment, AsaasSubscription } from './index'

type FakeWebhook = { id: string; url: string; email: string; authToken: string; events: readonly string[]; enabled: boolean; interrupted: boolean }

/**
 * Asaas falso (desenvolvimento e teste): tudo em memória. Anota cada chamada, cria o primeiro pagamento junto com a assinatura e
 * deixa o teste forçar falhas (`failNext`) e mexer no estado (`setPayment`, `addSubscriptionPayment`).
 */
export type FakeAsaas = AsaasGateway & {
  calls: { op: string; args: unknown }[]
  payments: Map<string, AsaasPayment>
  subscriptions: Map<string, AsaasSubscription>
  webhooks: Map<string, FakeWebhook>
  /**
   * A próxima chamada da operação falha com o erro dado. `'no_response'` simula o POST que o Asaas executou mas cuja resposta se
   * perdeu: a operação acontece e a chamada lança `timeout`.
   */
  failNext(op: keyof AsaasGateway, err: IntegrationError | 'no_response'): void
  /** Um novo mês pendente da assinatura (valor e forma da assinatura). */
  addSubscriptionPayment(subId: string, dueDate: string): AsaasPayment
  setPayment(id: string, patch: Partial<AsaasPayment>): void
  account: { accountName: string; pixKeyOk: boolean | null; accountId: string | null }
  /** "Hoje" do Asaas falso (AAAA-MM-DD): decide se um pagamento reaberto fica PENDING ou OVERDUE. */
  today: string
}

export function fakeAsaas(opts: { today?: string } = {}): FakeAsaas {
  const calls: FakeAsaas['calls'] = []
  const payments = new Map<string, AsaasPayment>()
  const subscriptions = new Map<string, AsaasSubscription>()
  const webhooks = new Map<string, FakeWebhook>()
  const customers = new Map<string, string>()
  const failures = new Map<string, (IntegrationError | 'no_response')[]>()
  const account = { accountName: 'Conta Asaas (falsa)', pixKeyOk: true, accountId: 'wallet_fake_1' as string | null }
  let seq = 0
  const state = { today: opts.today ?? todayIn('America/Sao_Paulo') }
  const nextId = (prefix: string): string => `${prefix}_fake_${++seq}`
  const notFound = (): IntegrationError => new IntegrationError('rejected', 'O Asaas não encontrou o registro (falso).')

  /** Registra a chamada e aplica a falha agendada; devolve o resultado da operação. */
  const run = async <T>(op: keyof AsaasGateway, args: unknown, fn: () => T): Promise<T> => {
    calls.push({ op, args })
    const planned = failures.get(op)?.shift()
    if (planned instanceof IntegrationError) throw planned
    const result = fn()
    if (planned === 'no_response') throw new IntegrationError('timeout', 'O Asaas não respondeu a tempo (falso).')
    return result
  }
  const payment = (id: string): AsaasPayment => payments.get(id) ?? (() => { throw notFound() })()
  const subscription = (id: string): AsaasSubscription => subscriptions.get(id) ?? (() => { throw notFound() })()
  const newPayment = (sub: AsaasSubscription, dueDate: string): AsaasPayment => {
    const id = nextId('pay')
    const p: AsaasPayment = {
      id,
      subscriptionId: sub.id,
      customerId: sub.customerId,
      status: 'PENDING',
      deleted: false,
      valueCents: sub.valueCents,
      netValueCents: null,
      refundedCents: 0,
      dueDate,
      originalDueDate: dueDate,
      billingType: sub.billingType,
      invoiceUrl: `https://asaas.fake/i/${id}`,
      bankSlipUrl: sub.billingType === 'BOLETO' ? `https://asaas.fake/b/${id}` : null,
      paidDate: null,
      externalReference: null,
    }
    payments.set(id, p)
    return p
  }
  const patchPayment = (id: string, patch: Partial<AsaasPayment>): void => {
    payments.set(id, { ...payment(id), ...patch })
  }

  return {
    calls,
    payments,
    subscriptions,
    webhooks,
    account,
    get today() {
      return state.today
    },
    set today(v: string) {
      state.today = v
    },
    failNext(op, err) {
      failures.set(op, [...(failures.get(op) ?? []), err])
    },
    addSubscriptionPayment: (subId, dueDate) => newPayment(subscription(subId), dueDate),
    setPayment: (id, patch) => patchPayment(id, patch),

    getAccount: () => run('getAccount', {}, () => ({ ...account })),
    findCustomerByReference: (_c, ref) => run('findCustomerByReference', { ref }, () => (customers.has(ref) ? { id: customers.get(ref) as string } : null)),
    createCustomer: (_c, i) =>
      run('createCustomer', i, () => {
        const id = nextId('cus')
        customers.set(i.externalReference, id)
        return { id }
      }),
    createSubscription: (_c, i) =>
      run('createSubscription', i, () => {
        const sub: AsaasSubscription = {
          id: nextId('sub'),
          customerId: i.customerId,
          status: 'ACTIVE',
          deleted: false,
          valueCents: i.valueCents,
          nextDueDate: i.nextDueDate,
          billingType: i.billingType,
          externalReference: i.externalReference,
        }
        subscriptions.set(sub.id, sub)
        newPayment(sub, i.nextDueDate)
        return sub
      }),
    findSubscriptionByReference: (_c, ref) =>
      run('findSubscriptionByReference', { ref }, () => [...subscriptions.values()].find((s) => s.externalReference === ref && !s.deleted) ?? null),
    getSubscription: (_c, id) => run('getSubscription', { id }, () => subscription(id)),
    listSubscriptionPayments: (_c, id) =>
      run('listSubscriptionPayments', { id }, () => {
        subscription(id)
        return [...payments.values()].filter((p) => p.subscriptionId === id)
      }),
    updateSubscription: (_c, id, i) =>
      run('updateSubscription', { id, ...i }, () => {
        subscriptions.set(id, { ...subscription(id), valueCents: i.valueCents })
        if (i.updatePendingPayments) {
          for (const p of payments.values()) {
            if (p.subscriptionId === id && !p.deleted && (p.status === 'PENDING' || p.status === 'OVERDUE')) patchPayment(p.id, { valueCents: i.valueCents })
          }
        }
      }),
    deleteSubscription: (_c, id) =>
      run('deleteSubscription', { id }, () => {
        const sub = subscriptions.get(id)
        if (sub !== undefined) subscriptions.set(id, { ...sub, deleted: true, status: 'INACTIVE' })
        for (const p of payments.values()) {
          if (p.subscriptionId === id && (p.status === 'PENDING' || p.status === 'OVERDUE')) patchPayment(p.id, { deleted: true })
        }
      }),
    getPayment: (_c, id) => run('getPayment', { id }, () => payment(id)),
    updatePayment: (_c, id, i) =>
      run('updatePayment', { id, ...i }, () => {
        patchPayment(id, { ...(i.dueDate === undefined ? {} : { dueDate: i.dueDate }), ...(i.valueCents === undefined ? {} : { valueCents: i.valueCents }) })
      }),
    getPix: (_c, id) =>
      run('getPix', { id }, () => {
        const p = payment(id)
        if (!account.pixKeyOk && p.billingType === 'BOLETO') return null
        return { payload: `00020126fake${id}`, expiresAt: '2099-12-31 23:59:59' }
      }),
    getIdentificationField: (_c, id) => run('getIdentificationField', { id }, () => (payment(id).billingType === 'PIX' ? null : `00190.00009 01234.567890 12345.678901 1 00000000000000`)),
    receiveInCash: (_c, id, i) =>
      run('receiveInCash', { id, ...i }, () => {
        const p = payment(id)
        if (p.deleted || p.status === 'RECEIVED' || p.status === 'CONFIRMED' || p.status === 'RECEIVED_IN_CASH') {
          throw new IntegrationError('rejected', 'O Asaas não aceita confirmar este pagamento (falso).')
        }
        patchPayment(id, { status: 'RECEIVED_IN_CASH', paidDate: i.paymentDate, netValueCents: i.valueCents })
      }),
    undoReceiveInCash: (_c, id) =>
      run('undoReceiveInCash', { id }, () => {
        patchPayment(id, { status: payment(id).dueDate < state.today ? 'OVERDUE' : 'PENDING', paidDate: null, netValueCents: null })
      }),
    refundPayment: (_c, id) =>
      run('refundPayment', { id }, () => {
        patchPayment(id, { status: 'REFUNDED', refundedCents: payment(id).valueCents })
      }),
    deletePayment: (_c, id) =>
      run('deletePayment', { id }, () => {
        if (payments.has(id)) patchPayment(id, { deleted: true })
      }),
    restorePayment: (_c, id) =>
      run('restorePayment', { id }, () => {
        patchPayment(id, { deleted: false })
      }),
    createWebhook: (_c, i) =>
      run('createWebhook', i, () => {
        const id = nextId('wh')
        webhooks.set(id, { id, ...i, enabled: true, interrupted: false })
        return { id }
      }),
    getWebhook: (_c, id) =>
      run('getWebhook', { id }, () => {
        const w = webhooks.get(id)
        return w === undefined ? null : { enabled: w.enabled, interrupted: w.interrupted }
      }),
    reactivateWebhook: (_c, id) =>
      run('reactivateWebhook', { id }, () => {
        const w = webhooks.get(id)
        if (w === undefined) throw notFound()
        webhooks.set(id, { ...w, enabled: true, interrupted: false })
      }),
    deleteWebhook: (_c, id) =>
      run('deleteWebhook', { id }, () => {
        webhooks.delete(id)
      }),
  }
}

/** O `gw` é o Asaas falso (e não o real)? */
export function isFakeAsaas(gw: AsaasGateway): gw is FakeAsaas {
  return 'failNext' in gw && 'addSubscriptionPayment' in gw
}
