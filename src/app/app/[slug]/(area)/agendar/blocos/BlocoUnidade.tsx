import { MapPin, Phone } from 'lucide-react'
import type { UnitBrief } from '@/server/domain/units/units'
import type { Pedido } from '../../../_lib/consulta'
import { Bloco, Carregando, ConsultaFalhou } from './Bloco'

/** Qual unidade? Cartões com nome, endereço e telefone, só das unidades que têm quem faça os serviços escolhidos. */
export function BlocoUnidade({
  pedido,
  tentar,
  escolhida,
  rolar,
  onEscolher,
}: {
  pedido: Pedido<{ obrigatoria: boolean; unidades: UnitBrief[] }> | null
  tentar: () => void
  escolhida: string | null
  rolar: boolean
  onEscolher: (id: string) => void
}) {
  return (
    <Bloco id="unidade" title="Qual unidade?" rolar={rolar}>
      {pedido === null ? (
        <Carregando altura="5rem" />
      ) : !pedido.ok ? (
        <ConsultaFalhou message={pedido.message} onTentar={tentar} />
      ) : pedido.unidades.length === 0 ? (
        <p className="af-cl-casc__empty" role="status">
          Nenhuma unidade faz esses serviços agora. Fale com a loja.
        </p>
      ) : (
        <div className="af-cl-units">
          {pedido.unidades.map((u) => (
            <button key={u.id} type="button" className="af-cl-unit" aria-pressed={escolhida === u.id} onClick={() => onEscolher(u.id)}>
              <span className="af-cl-unit__name">{u.name}</span>
              {u.addressLabel !== '' ? (
                <span className="af-cl-unit__line">
                  <MapPin size={14} aria-hidden="true" />
                  {u.addressLabel}
                </span>
              ) : null}
              {u.phoneLabel ? (
                <span className="af-cl-unit__line">
                  <Phone size={14} aria-hidden="true" />
                  {u.phoneLabel}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}
    </Bloco>
  )
}
