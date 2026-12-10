'use server'
import { revalidatePath } from 'next/cache'
import { createPlan, deletePlan, setPlanActive, updatePlan } from '@/server/domain/platform/billing/plans'
import type { PlanInput } from '@/server/domain/platform/billing/plans'
import { erroDeCampo, feito, ler, renomear } from '@/app/_lib/campos'
import type { Campos } from '@/app/_lib/campos'
import { parseMoney } from '@/ui/money'
import { adminAction } from '../_lib/action'

/*
 * Ações da aba Planos. As regras (versão, plano em uso, nome repetido) são do domínio; aqui o formulário vira o que ele pede.
 */

const NOMES = ['name', 'description', 'value', 'cycle', 'method', 'commitmentMonths']
const CAMPOS_DO_DOMINIO = { valueCents: 'value' }

function atualizar(): void {
  revalidatePath('/dev/cobranca')
}

const versao = (v: Campos): number => Number(v.version)

/** O plano do formulário, na forma do domínio; o que o domínio valida (ciclo, forma, limites) segue para lá. */
function planoDe(v: Campos): PlanInput {
  const cents = parseMoney(v.value ?? '')
  if (cents === null) throw erroDeCampo('value', 'Digite um valor em reais, por exemplo 119,00.')
  const meses = (v.commitmentMonths ?? '').trim()
  return {
    name: v.name ?? '',
    description: v.description ?? '',
    valueCents: cents,
    cycle: v.cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY',
    method: (v.method ?? 'PIX_CARD') as PlanInput['method'],
    commitmentMonths: meses === '' ? 0 : Number(meses),
  }
}

/** Erro do domínio com o nome de campo do formulário (`valueCents` é o campo `value`). */
async function noFormulario<R>(feita: Promise<R>): Promise<R> {
  try {
    return await feita
  } catch (err) {
    throw renomear(err, CAMPOS_DO_DOMINIO)
  }
}

export const criarPlano = adminAction(
  (fd) => ler(fd, NOMES),
  (admin, v) => noFormulario(createPlan(admin, planoDe(v))),
  (r, v) => {
    atualizar()
    return feito('Plano criado.', v)
  },
)

export const editarPlano = adminAction(
  (fd) => ler(fd, [...NOMES, 'planId', 'version']),
  (admin, v) => noFormulario(updatePlan(admin, v.planId ?? '', planoDe(v), versao(v))),
  (r, v) => {
    atualizar()
    return feito('Plano salvo.', v)
  },
)

export const trocarSituacaoDoPlano = adminAction(
  (fd) => ler(fd, ['planId', 'version', 'active']),
  (admin, v) => setPlanActive(admin, v.planId ?? '', v.active === 'true', versao(v)),
  (r, v) => {
    atualizar()
    return feito(v.active === 'true' ? 'Plano ativado.' : 'Plano desativado.', v)
  },
)

export const apagarPlano = adminAction(
  (fd) => ler(fd, ['planId']),
  (admin, v) => deletePlan(admin, v.planId ?? ''),
  (r, v) => {
    atualizar()
    return feito('Plano apagado.', v)
  },
)
