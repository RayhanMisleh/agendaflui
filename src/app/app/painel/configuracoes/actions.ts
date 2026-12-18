'use server'
import { updateBrandColors, updateBusinessProfile } from '@/server/domain/settings/business-profile'
import { createClosure, deleteClosure, previewClosure } from '@/server/domain/settings/closures'
import { DEFAULT_NOTIFICATION_SETTINGS, updateNotificationSettings } from '@/server/domain/settings/notification-settings'
import type { NotificationSettings } from '@/server/domain/settings/notification-settings'
import { updateNicheOptions } from '@/server/domain/settings/niche-settings'
import { updateSchedulingRules } from '@/server/domain/settings/scheduling-rules'
import { lookupUnitPostalCode } from '@/server/domain/units/cep'
import { archiveUnit, createUnit, reorderUnits, restoreUnit, setFranchise, updateUnit } from '@/server/domain/units/units'
import { erroDeCampo, feito, ler } from '@/app/_lib/campos'
import { camposDaUnidade, entradaDaUnidade, moverNaLista } from '@/app/_lib/unidades'
import type { Campos } from '@/app/_lib/campos'
import { tenantAction } from '../_lib/action'
import { atualizarPainel } from '../_lib/revalidar'
import { comConflito } from './versao'

/*
 * Ações da tela de configurações. Cada seção grava sozinha e passa por `tenantAction`: a capacidade é conferida aqui e de
 * novo no domínio. Termos, regras e avisos dividem uma só versão (`business_settings.version`): o formulário leva a versão
 * que a página leu, e depois de cada gravação a página é recarregada para trazer a nova. Versão velha vira o aviso de
 * conflito e o que a pessoa digitou volta nos campos.
 */

const versao = (v: Campos): number => Number(v.version)

const NEGOCIO = ['version', 'name', 'contactEmail', 'contactPhone'] as const

export const salvarNegocio = tenantAction(
  'manage_account',
  (fd) => ler(fd, NEGOCIO),
  async (ctx, v) => {
    try {
      await updateBusinessProfile(ctx, versao(v), {
        name: v.name ?? '',
        contactEmail: v.contactEmail ?? '',
        contactPhone: v.contactPhone ?? '',
      })
    } catch (err) {
      throw comConflito(err)
    }
    atualizarPainel()
    return 'Dados salvos.'
  },
  (mensagem, v) => feito(mensagem, v),
)

export const salvarCores = tenantAction(
  'manage_account',
  (fd) => ler(fd, ['version', 'primary', 'accent']),
  async (ctx, v) => {
    try {
      await updateBrandColors(ctx, versao(v), {
        primary: (v.primary ?? '').trim(),
        accent: (v.accent ?? '').trim(),
      })
    } catch (err) {
      throw comConflito(err)
    }
    atualizarPainel()
    return 'Cores salvas.'
  },
  (mensagem, v) => feito(mensagem, v),
)

const NUMEROS_REGRAS = ['slotStepMin', 'minLeadMin', 'maxAdvanceDays', 'customerChangeWindowMin', 'bufferMin'] as const

export const salvarRegras = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['version', ...NUMEROS_REGRAS], ['autoConfirm']),
  async (ctx, v) => {
    for (const n of NUMEROS_REGRAS) {
      if ((v[n] ?? '').trim() === '') throw erroDeCampo(n, 'Preencha este campo com um número.')
    }
    try {
      await updateSchedulingRules(
        ctx,
        {
          slotStepMin: Number(v.slotStepMin),
          minLeadMin: Number(v.minLeadMin),
          maxAdvanceDays: Number(v.maxAdvanceDays),
          customerChangeWindowMin: Number(v.customerChangeWindowMin),
          bufferMin: Number(v.bufferMin),
          autoConfirm: v.autoConfirm === 'on',
        },
        versao(v),
      )
    } catch (err) {
      throw comConflito(err)
    }
    atualizarPainel()
    return 'Regras salvas.'
  },
  (mensagem, v) => feito(mensagem, v),
)

/** "Animais atendidos": a caixa `servesCats` só chega marcada (o interruptor escreve um campo escondido). */
export const salvarAnimais = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['version'], ['servesCats']),
  async (ctx, v) => {
    try {
      await updateNicheOptions(ctx, {
        servesCats: v.servesCats === 'on',
        version: versao(v),
      })
    } catch (err) {
      throw comConflito(err)
    }
    atualizarPainel()
    return 'Animais atendidos salvos.'
  },
  (mensagem, v) => feito(mensagem, v),
)

const TIPOS_DE_AVISO = Object.keys(DEFAULT_NOTIFICATION_SETTINGS)

/** Uma caixa por tipo (`TIPO__email`); caixa desmarcada desliga. */
export const salvarAvisos = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['version'], TIPOS_DE_AVISO.map((k) => `${k}__email`)),
  async (ctx, v) => {
    const todos = Object.fromEntries(TIPOS_DE_AVISO.map((k) => [k, { email: v[`${k}__email`] === 'on' }]))
    try {
      await updateNotificationSettings(ctx, todos as NotificationSettings, versao(v))
    } catch (err) {
      throw comConflito(err)
    }
    atualizarPainel()
    return 'Avisos salvos.'
  },
  (mensagem, v) => feito(mensagem, v),
)

// ---------------------------------------------------------------- fechamentos

/** O que foi confirmado: o intervalo exato que a pessoa viu no aviso. Mudar uma data pede nova confirmação. */
const assinaturaDe = (v: Campos): string => [v.startDate, v.endDate].join('|')

type ResultadoFechamento = { gravado: true } | { gravado: false; afetados: number; assinatura: string }

/**
 * Cria um fechamento. Se o intervalo cobre agendamentos, a primeira chamada não grava: devolve quantos são e a assinatura
 * do intervalo (`values.confirm`); só com ela de volta o fechamento é criado. Os agendamentos não são cancelados.
 */
export const criarFechamento = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['startDate', 'endDate', 'reason', 'confirm']),
  async (ctx, v): Promise<ResultadoFechamento> => {
    const intervalo = {
      startDate: v.startDate ?? '',
      endDate: v.endDate ?? '',
    }
    const { affectedAppointments } = await previewClosure(ctx, intervalo)
    if (affectedAppointments > 0 && v.confirm !== assinaturaDe(v)) {
      return {
        gravado: false,
        afetados: affectedAppointments,
        assinatura: assinaturaDe(v),
      }
    }
    await createClosure(ctx, { ...intervalo, reason: v.reason ?? '' })
    atualizarPainel()
    return { gravado: true }
  },
  (r, v) =>
    r.gravado
      ? feito('Fechamento criado.', {
          ...v,
          confirm: '',
          startDate: '',
          endDate: '',
          reason: '',
        })
      : {
          ok: false,
          message: `Este fechamento cobre ${r.afetados} ${r.afetados === 1 ? 'agendamento' : 'agendamentos'}. Eles não são cancelados. Confirme para fechar mesmo assim.`,
          fields: {},
          values: { ...v, affected: String(r.afetados), confirm: r.assinatura },
        },
)

export const removerFechamento = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['id']),
  async (ctx, v) => {
    await deleteClosure(ctx, v.id ?? '')
    atualizarPainel()
    return 'Fechamento removido.'
  },
  (mensagem, v) => feito(mensagem, v),
)

// ---------------------------------------------------------------- unidades

export const salvarFranquia = tenantAction(
  'manage_settings',
  (fd) => ler(fd, [], ['isFranchise']),
  async (ctx, v) => {
    await setFranchise(ctx, v.isFranchise === 'on')
    atualizarPainel()
    return 'Franquia salva.'
  },
  (mensagem, v) => feito(mensagem, v),
)

export const criarUnidade = tenantAction(
  'manage_settings',
  (fd) => ler(fd, camposDaUnidade()),
  async (ctx, v) => {
    const u = await createUnit(ctx, entradaDaUnidade(v))
    atualizarPainel()
    return `${u.name} adicionada.`
  },
  (mensagem) => feito(mensagem, {}),
)

export const salvarUnidade = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['id', ...camposDaUnidade()], ['active']),
  async (ctx, v) => {
    const u = await updateUnit(ctx, v.id ?? '', {
      ...entradaDaUnidade(v),
      active: v.active === 'on',
    })
    atualizarPainel()
    return `${u.name} salva.`
  },
  (mensagem, v) => feito(mensagem, v),
)

export const arquivarUnidade = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['id']),
  async (ctx, v) => {
    await archiveUnit(ctx, v.id ?? '')
    atualizarPainel()
    return 'Unidade arquivada.'
  },
  (mensagem, v) => feito(mensagem, v),
)

export const restaurarUnidade = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['id']),
  async (ctx, v) => {
    const u = await restoreUnit(ctx, v.id ?? '')
    atualizarPainel()
    return `${u.name} restaurada.`
  },
  (mensagem, v) => feito(mensagem, v),
)

export const moverUnidade = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['id', 'sentido', 'ids']),
  async (ctx, v) => {
    await reorderUnits(ctx, moverNaLista(v.ids ?? '', v.id ?? '', v.sentido ?? ''))
    atualizarPainel()
    return 'Ordem salva.'
  },
  (mensagem, v) => feito(mensagem, v),
)

/** Rua, cidade e estado de um CEP para o formulário da unidade (volta em `values`; erro volta em `message`). */
export const consultarCepDaUnidade = tenantAction(
  'manage_settings',
  (fd) => ler(fd, ['cep']),
  (ctx, v) => lookupUnitPostalCode(ctx, v.cep ?? ''),
  (r, v) => feito('', v, { street: r.street, city: r.city, state: r.state }),
)
