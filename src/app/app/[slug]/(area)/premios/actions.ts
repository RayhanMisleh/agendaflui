'use server'
import { assertCustomerRate } from '@/server/auth/customer-access'
import { DomainError, type DomainReason } from '@/server/domain/errors'
import { cancelRedemption, redeemPrize } from '@/server/domain/loyalty/redemptions'
import { erroDeCampo, feito, ler } from '@/app/_lib/campos'
import { clienteAction } from '../../_lib/acao'
import { atualizarLoja } from '../../_lib/revalidar'

/*
 * Ações dos Prêmios. O cliente vem sempre da sessão (`clienteAction`): nenhum id de cliente é lido do formulário, e o domínio
 * confere de novo que o prêmio e o resgate são dele. Quando a recusa vem de a tela estar velha (custo mudou, prêmio acabou ou
 * saiu, saldo mudou, resgate já entregue ou fora do prazo), a loja é relida junto: o cartão e a lista mostram o estado de agora
 * e a nova tentativa manda o custo novo.
 */

const TELA_VELHA: ReadonlySet<DomainReason> = new Set<DomainReason>(['changed', 'out_of_stock', 'insufficient_points', 'invalid_transition', 'too_late'])

async function relendoSeVelha<T>(operacao: () => Promise<T>): Promise<T> {
  try {
    return await operacao()
  } catch (err) {
    if (err instanceof DomainError && (err.code === 'not_found' || (err.reason !== undefined && TELA_VELHA.has(err.reason)))) atualizarLoja()
    throw err
  }
}

export const resgatarPremio = clienteAction(
  (fd) => ler(fd, ['prizeId', 'expectedCostPoints', 'key']),
  async (v, c) => {
    await assertCustomerRate(v, 'redeem', v.ctx.clock())
    const custo = (c.expectedCostPoints ?? '').trim()
    if (custo !== '' && !/^\d{1,9}$/.test(custo)) throw erroDeCampo('expectedCostPoints', 'Atualize a página para ver o custo de agora.')
    const chave = (c.key ?? '').trim()
    await relendoSeVelha(() =>
      redeemPrize(v.ctx, { prizeId: c.prizeId ?? '', ...(custo !== '' ? { expectedCostPoints: Number(custo) } : {}), ...(chave !== '' ? { idempotencyKey: chave } : {}) }),
    )
    atualizarLoja()
    return 'Resgate pedido. Retire no balcão.'
  },
  (mensagem, c) => feito(mensagem, c),
)

export const cancelarResgate = clienteAction(
  (fd) => ler(fd, ['id']),
  async (v, c) => {
    await relendoSeVelha(() => cancelRedemption(v.ctx, c.id ?? ''))
    atualizarLoja()
    return 'Resgate cancelado. Os pontos voltaram para você.'
  },
  (mensagem, c) => feito(mensagem, c),
)
