import type { ReactNode } from 'react'
import type { PriceVariant } from '@/server/db/generated/client'
import type { Pedido } from '../../_lib/consulta'
import type { ServicoPedido } from './fluxo'
import type { UnitBrief } from '@/server/domain/units/units'
import type { ProfissionalDaLista, SemanasLivres, ServicoDoPet } from './consultas'

/** O pet como o Agendar o mostra (só o que cabe no navegador). */
export type PetDoFluxo = {
  id: string
  name: string
  typeLabel: string
  rangeLabel: string | null
  variant: PriceVariant
  photoUrl: string | null
  /** Gato com gatos desligados não se agenda. */
  bookable: boolean
}

export type Consultas = {
  servicos: (petId: string) => Promise<Pedido<{ servicos: ServicoDoPet[] }>>
  unidades: (serviceIds: string[]) => Promise<Pedido<{ obrigatoria: boolean; unidades: UnitBrief[] }>>
  profissionais: (serviceIds: string[], unitId: string | null) => Promise<Pedido<{ profissionais: ProfissionalDaLista[] }>>
  /** Até 4 semanas a partir de `from`, cada dia com os horários livres: uma ida ao servidor para a grade inteira. */
  semanas: (q: { from: string; serviceIds: string[]; petId: string; professionalId: string | null; rescheduling: string | null; unitId: string | null }) => Promise<Pedido<SemanasLivres>>
}

export type RemarcacaoDaCascata = { id: string; petId: string | null; petName: string | null; serviceIds: string[]; services: { name: string; priceCents: number }[]; totalCents: number; professionalId: string; professionalName: string; unit: UnitBrief | null }

/** O que o Agendar recebe das telas (Serviços e Remarcar): o gancho `useAgendar` lê isto. */
export type AgendarProps = {
  slug: string
  /** Hoje, no fuso da loja (`AAAA-MM-DD`). */
  today: string
  pets: PetDoFluxo[]
  modo: 'novo' | 'remarcar'
  inicial?: {
    petId?: string | null
    serviceIds?: string[]
    professionalId?: string | null
    singleProfessional?: boolean
    /** Conta de várias unidades, e a unidade pedida pelo endereço. */
    multi?: boolean
    unitId?: string | null
    /** Serviços pedidos à espera do pet (2+ pets): aplicados quando o pet é escolhido. */
    pedidos?: ServicoPedido[]
    /** Aviso do servidor sobre o que caiu da pré-seleção. */
    aviso?: string | null
  }
  remarcacao?: RemarcacaoDaCascata
  /** A Google Agenda na comemoração (montada pela página: conectar ou "na sua agenda"). */
  agenda?: ReactNode
  /** Para teste: troca as consultas ao servidor. */
  consultas?: Consultas
}
