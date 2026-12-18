'use server'
import { assertCustomerRate, type CustomerVisit } from '@/server/auth/customer-access'
import { listServicesForPet } from '@/server/domain/catalog/pet-services'
import { listServices } from '@/server/domain/catalog/services'
import { listAvailableDaysWithSlots } from '@/server/domain/scheduling/availability'
import { getSchedulingRules } from '@/server/domain/settings/scheduling-rules'
import { getNicheSettings } from '@/server/domain/settings/niche-settings'
import { listProfessionals } from '@/server/domain/team/professionals'
import { getUnitChoices } from '@/server/domain/units/choices'
import type { UnitBrief } from '@/server/domain/units/units'
import { addDays, compareLocalDates, todayIn, toIsoInstant } from '@/server/time'
import { formatDuration } from '@/shared/duration'
import { SERVICE_ICON_NAMES, type ServiceIconName } from '@/shared/service-icons'
import { consultar, type Pedido } from '../../_lib/consulta'

/*
 * Consultas do Agendar (horários, serviços, profissionais): server actions que o cliente chama conforme escolhe. Cada uma
 * relê a visita (`consultar`): sem vínculo ativo com ESTA loja nada roda. Quem decide é o domínio, que só entrega o pet e o
 * agendamento do próprio cliente. A de horários conta no limite `availability` (por cliente).
 */

export type ServicoDoPet = {
  id: string
  name: string
  description: string | null
  icon: ServiceIconName
  imageUrl: string | null
  priceCents: number
  durationMin: number
  durationLabel: string
  clubOnly: boolean
  /** Serviço do Clube e o cliente ainda não é do Clube: aparece, mas não se escolhe. */
  locked: boolean
}

export type ProfissionalDaLista = { id: string; name: string; avatarUrl: string | null }
export type HorarioLivre = { iso: string; label: string }
/** Um dia da grade com os horários livres dele (vazio: dia cinza, sem toque). */
export type DiaLivre = { date: string; horarios: HorarioLivre[] }
export type SemanasLivres = { dias: DiaLivre[]; anterior: string | null; proximo: string | null }

/** Quatro semanas por vez: a grade de 7 colunas fecha em 4 linhas. */
const DIAS_POR_VEZ = 28

const icone = (nome: string): ServiceIconName => (SERVICE_ICON_NAMES as readonly string[]).includes(nome) ? (nome as ServiceIconName) : SERVICE_ICON_NAMES[0]

function ids(valor: unknown, max = 20): string[] {
  return Array.isArray(valor) ? valor.filter((v): v is string => typeof v === 'string').slice(0, max) : []
}

async function doClube(v: CustomerVisit): Promise<boolean> {
  const c = await v.ctx.db.customer.findUnique({ where: { id: v.customerId }, select: { isClubMember: true } })
  return c?.isClubMember === true
}

/** Os serviços feitos para o pet, com o preço e o tempo do porte dele. Sem nicho (loja sem pets), `petId` vazio lista a loja. */
export async function servicosDoPet(slug: string, petId: string): Promise<Pedido<{ servicos: ServicoDoPet[] }>> {
  return consultar(slug, async (v) => {
    const clube = await doClube(v)
    const monta = (s: { id: string; name: string; description: string | null; icon: string; imageUrl: string | null; clubOnly: boolean }, priceCents: number, durationMin: number): ServicoDoPet => ({
      id: s.id,
      name: s.name,
      description: s.description,
      icon: icone(s.icon),
      imageUrl: s.imageUrl,
      priceCents,
      durationMin,
      durationLabel: formatDuration(durationMin),
      clubOnly: s.clubOnly,
      locked: s.clubOnly && !clube,
    })
    if ((await getNicheSettings(v.ctx)).niche === null) {
      return { servicos: (await listServices(v.ctx)).map((s) => monta(s, s.priceCents, s.durationMin)) }
    }
    const opcoes = await listServicesForPet(v.ctx, petId)
    return {
      servicos: opcoes.flatMap((o) => (o.offered && o.priceCents !== null && o.durationMin !== null ? [monta(o.service, o.priceCents, o.durationMin)] : [])),
    }
  })
}

/** As unidades que têm profissional para os serviços escolhidos (`obrigatoria` falso: conta de uma unidade só, sem passo). */
export async function unidadesPara(slug: string, serviceIds: string[]): Promise<Pedido<{ obrigatoria: boolean; unidades: UnitBrief[] }>> {
  return consultar(slug, async (v) => {
    const { required, units } = await getUnitChoices(v.ctx, ids(serviceIds))
    return { obrigatoria: required, unidades: units.map((u) => ({ id: u.id, name: u.name, addressLabel: u.addressLabel, phoneLabel: u.phoneLabel })) }
  })
}

/** Os profissionais que fazem todos os serviços escolhidos (e atendem na unidade, quando há). */
export async function profissionaisPara(slug: string, serviceIds: string[], unitId: string | null = null): Promise<Pedido<{ profissionais: ProfissionalDaLista[] }>> {
  return consultar(slug, async (v) => {
    const lista = await listProfessionals(v.ctx, { serviceIds: ids(serviceIds), ...(unitId ? { unitId } : {}) })
    return { profissionais: lista.map((p) => ({ id: p.id, name: p.name, avatarUrl: p.avatarUrl })) }
  })
}

type ConsultaDeHorario = { serviceIds: string[]; petId: string; professionalId: string | null; rescheduling: string | null; unitId?: string | null }

function escopo(q: ConsultaDeHorario) {
  const serviceIds = ids(q.serviceIds)
  return {
    ...(serviceIds.length > 0 || !q.rescheduling ? { serviceIds } : {}),
    petId: q.petId === '' ? null : q.petId,
    professionalId: q.professionalId === '' ? null : q.professionalId,
    rescheduling: q.rescheduling === '' ? null : q.rescheduling,
    ...(q.unitId ? { unitId: q.unitId } : {}),
  }
}

/**
 * Até 28 dias a partir de `from` (nunca antes de hoje nem depois do alcance máximo da loja), cada um com os horários livres.
 * Uma consulta só para a grade inteira: trocar de dia não vai ao servidor. `anterior`/`proximo` dizem de onde vêm as 4 semanas
 * vizinhas (`null`: não há).
 */
export async function semanasLivres(slug: string, q: ConsultaDeHorario & { from: string }): Promise<Pedido<SemanasLivres>> {
  return consultar(slug, async (v) => {
    await assertCustomerRate(v, 'availability', v.ctx.clock())
    const hoje = todayIn(v.ctx.timeZone, v.ctx.clock())
    const limite = addDays(hoje, (await getSchedulingRules(v.ctx)).maxAdvanceDays)
    const from = compareLocalDates(q.from, hoje) < 0 ? hoje : q.from
    const to = [addDays(from, DIAS_POR_VEZ - 1), limite].sort(compareLocalDates)[0] ?? limite
    const antes = addDays(from, -DIAS_POR_VEZ)
    const anterior = compareLocalDates(from, hoje) > 0 ? (compareLocalDates(antes, hoje) < 0 ? hoje : antes) : null
    if (compareLocalDates(from, to) > 0) return { dias: [], anterior, proximo: null }
    const dias = await listAvailableDaysWithSlots(v.ctx, { from, to, ...escopo(q) })
    return {
      dias: dias.map((d) => ({ date: d.date, horarios: d.slots.map((s) => ({ iso: toIsoInstant(s.startsAt), label: s.label })) })),
      anterior,
      proximo: compareLocalDates(to, limite) < 0 ? addDays(to, 1) : null,
    }
  })
}
