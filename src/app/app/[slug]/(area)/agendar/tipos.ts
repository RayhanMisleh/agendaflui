import type { PriceVariant } from '@/server/db/generated/client'
import type { Pedido } from '../../_lib/consulta'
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
  profissionais: (serviceIds: string[]) => Promise<Pedido<{ profissionais: ProfissionalDaLista[] }>>
  /** Até 4 semanas a partir de `from`, cada dia com os horários livres: uma ida ao servidor para a grade inteira. */
  semanas: (q: { from: string; serviceIds: string[]; petId: string; professionalId: string | null; rescheduling: string | null }) => Promise<Pedido<SemanasLivres>>
}
