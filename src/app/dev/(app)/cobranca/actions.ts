'use server'
import { revalidatePath } from 'next/cache'
import type { BillingReminderStep } from '@/server/db/generated/client'
import { markReminder } from '@/server/domain/platform/billing/reminder-actions'
import { erroDeCampo, feito, ler } from '@/app/_lib/campos'
import { adminAction } from '../_lib/action'

/*
 * "Marcar como enviado" e "Pular" da fila "Para cobrar hoje". O formulário manda o mês, a etapa e a situação como valores
 * (cada botão tem o seu `status`); as regras (etapa devida, mês em aberto, repetição) são do domínio.
 */

const ETAPAS: readonly BillingReminderStep[] = ['BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3', 'PAID']

export const marcarAviso = adminAction(
  (fd) => ler(fd, ['paymentId', 'step', 'status']),
  async (admin, v) => {
    const etapa = ETAPAS.find((e) => e === v.step)
    if (etapa === undefined) throw erroDeCampo('step', 'Escolha a etapa do aviso.')
    const status = v.status === 'SENT' || v.status === 'SKIPPED' ? v.status : null
    if (status === null) throw erroDeCampo('status', 'Escolha entre enviado e pulado.')
    await markReminder(admin, v.paymentId ?? '', { step: etapa, status }, new Date())
    return status
  },
  (status, v) => {
    revalidatePath('/dev/cobranca')
    revalidatePath('/dev')
    revalidatePath('/dev/contas/[id]', 'layout')
    return feito(status === 'SENT' ? 'Aviso marcado como enviado.' : 'Aviso pulado.', v)
  },
)
