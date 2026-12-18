import 'server-only'
import { um } from '@/app/_lib/params'
import type { CustomerVisit } from '@/server/auth/customer-access'
import { listServicesForPet } from '@/server/domain/catalog/pet-services'
import { listServices } from '@/server/domain/catalog/services'
import { z } from '@/server/domain/errors'
import { listMyPets } from '@/server/domain/pets/pets'
import { getNicheSettings } from '@/server/domain/settings/niche-settings'
import { listProfessionals } from '@/server/domain/team/professionals'
import { listUnits, multiUnit } from '@/server/domain/units/units'
import { filtrarPedidos, type ServicoPedido } from './fluxo'
import type { PetDoFluxo } from './tipos'

export type InicialDaCascata = {
  petId: string | null
  serviceIds: string[]
  professionalId?: string | null
  singleProfessional: boolean
  /** Conta de várias unidades, e a unidade pedida (`?unidade=`, só se for ativa). */
  multi: boolean
  unitId: string | null
  pedidos: ServicoPedido[]
  aviso: string | null
}

export type CascataPreparada = {
  pets: PetDoFluxo[]
  /** Loja de pet shop sem nenhum pet: em vez dos passos, o convite para cadastrar o primeiro. */
  semPets: boolean
  inicial: InicialDaCascata
}

const uuid = z.uuid()

/**
 * Os dados do Agendar (tela Serviços). A pré-seleção (`?pet=&servicos=&profissional=`, de "De novo" e dos cartões de pet)
 * só vale para o que é deste cliente e é oferecido ao pet: o resto cai (com aviso, no caso dos serviços). Com um pet só (ou
 * loja sem nicho) o Agendar abre já nos serviços; com 2+ pets abre no pet e guarda os serviços pedidos. Quem decide no fim é o
 * domínio, ao marcar.
 */
export async function prepararCascata(visit: CustomerVisit, sp: Record<string, string | string[] | undefined>): Promise<CascataPreparada> {
  const { ctx } = visit
  const nicho = await getNicheSettings(ctx)
  const meus = nicho.niche === null ? [] : await listMyPets(ctx)
  const pets: PetDoFluxo[] = meus.map((p) => ({
    id: p.id,
    name: p.name,
    typeLabel: p.typeLabel,
    rangeLabel: p.rangeLabel,
    variant: p.variant,
    photoUrl: p.photoUrl,
    bookable: p.species !== 'CAT' || nicho.options.servesCats,
  }))
  const agendaveis = pets.filter((p) => p.bookable)
  const pedidoPet = um(sp.pet)
  const petId = agendaveis.find((p) => p.id === pedidoPet)?.id ?? (agendaveis.length === 1 ? (agendaveis[0]?.id ?? null) : null)

  // Serviços pedidos: só os do catálogo ativo. Sem o pet decidido (2+ pets), ficam guardados para quando o pet for escolhido;
  // com o pet (ou sem nicho), só ficam os que ele pode receber, e um aviso curto diz o que caiu.
  const pedidos = um(sp.servicos).split(',').filter((id) => uuid.safeParse(id).success).slice(0, 10)
  let serviceIds: string[] = []
  let pedidosDoFluxo: ServicoPedido[] = []
  let aviso: string | null = null
  if (pedidos.length > 0) {
    const catalogo = await listServices(ctx)
    const conhecidos = pedidos.flatMap((id) => catalogo.filter((c) => c.id === id).map((c) => ({ id: c.id, name: c.name })))
    if (nicho.niche !== null && petId === null) {
      pedidosDoFluxo = conhecidos
    } else if (conhecidos.length > 0) {
      const [livres, cliente] = await Promise.all([
        nicho.niche === null ? catalogo.map((c) => c.id) : listServicesForPet(ctx, petId ?? '').then((ofs) => ofs.filter((o) => o.offered).map((o) => o.service.id)),
        ctx.db.customer.findUnique({ where: { id: visit.customerId }, select: { isClubMember: true } }),
      ])
      const doClube = cliente?.isClubMember === true
      const servicos = livres.map((id) => ({ id, locked: !doClube && catalogo.some((c) => c.id === id && c.clubOnly) }))
      const filtro = filtrarPedidos(conhecidos, servicos, pets.find((p) => p.id === petId)?.name ?? null)
      serviceIds = filtro.ids
      aviso = filtro.aviso
    }
  }
  const multi = await multiUnit(ctx)
  const unidades = multi ? await listUnits(ctx) : []
  const unitId = multi && serviceIds.length > 0 ? (unidades.find((u) => u.id === um(sp.unidade))?.id ?? null) : null
  let professionalId: string | null | undefined
  let single = false
  // Em conta de várias unidades o profissional só se decide depois da unidade (o passo dela vem antes).
  if (serviceIds.length > 0 && (!multi || unitId !== null)) {
    const quem = await listProfessionals(ctx, { serviceIds, ...(unitId ? { unitId } : {}) })
    const pedido = um(sp.profissional)
    if (quem.length === 1 && quem[0]) {
      single = true
      professionalId = quem[0].id
    } else if (pedido !== '' && quem.some((x) => x.id === pedido)) {
      professionalId = pedido
    }
  }
  return {
    pets,
    semPets: nicho.niche !== null && meus.length === 0,
    inicial: { petId, serviceIds, ...(professionalId !== undefined ? { professionalId } : {}), singleProfessional: single, multi, unitId, pedidos: pedidosDoFluxo, aviso },
  }
}
