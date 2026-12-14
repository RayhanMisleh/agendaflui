import { Check, Crown } from 'lucide-react'
import { Carrossel, ServiceArt } from '@/ui/components'
import { formatDuration, formatMoney } from '@/ui/format'
import type { Pedido } from '../../../_lib/consulta'
import type { ServicoDoPet } from '../consultas'
import { Bloco, Carregando, ConsultaFalhou } from './Bloco'

/** "2 serviços, 1 h 30, R$ 120,00": o que está escolhido até agora. */
export function somaDosServicos(escolhidos: ServicoDoPet[]): string {
  const minutos = escolhidos.reduce((t, s) => t + s.durationMin, 0)
  const cents = escolhidos.reduce((t, s) => t + s.priceCents, 0)
  return `${escolhidos.length} ${escolhidos.length === 1 ? 'serviço' : 'serviços'}, ${formatDuration(minutos)}, ${formatMoney(cents)}`
}

function CartaoServico({ s, marcado, onAlternar }: { s: ServicoDoPet; marcado: boolean; onAlternar: () => void }) {
  return (
    <label className={`af-cl-svcpick${marcado ? ' is-checked' : ''}${s.locked ? ' is-disabled' : ''}`}>
      <input type="checkbox" name="servico" value={s.id} className="af-cl-svcpick__input" checked={marcado} disabled={s.locked} onChange={onAlternar} />
      <span className="af-cl-svcpick__media" aria-hidden="true">
        {s.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a foto vem do armazenamento da conta; sem otimização aqui
          <img src={s.imageUrl} alt="" draggable={false} />
        ) : (
          <ServiceArt icon={s.icon} />
        )}
        {s.clubOnly ? (
          <span className="af-cl-svcpick__club">
            <Crown size={12} aria-hidden="true" />
            Clube
          </span>
        ) : null}
        <span className="af-cl-svcpick__check">
          <Check size={16} strokeWidth={3} />
        </span>
      </span>
      <span className="af-cl-svcpick__body">
        <span className="af-cl-svcpick__name">{s.name}</span>
        <span className="af-cl-svcpick__meta">
          <span>{s.durationLabel}</span>
          <span className="af-cl-svcpick__price af-tabular">{formatMoney(s.priceCents)}</span>
        </span>
        {s.locked ? <span className="af-cl-svcpick__reason">Só para quem é do Clube</span> : null}
      </span>
    </label>
  )
}

/** Qual serviço? Carrossel de cartões grandes com foto; dá para somar mais de um e o resumo acompanha. */
export function BlocoServicos({
  pedido,
  tentar,
  escolhidos,
  petRotulo,
  rolar,
  grade = false,
  onAlternar,
}: {
  pedido: Pedido<{ servicos: ServicoDoPet[] }> | null
  tentar: () => void
  escolhidos: string[]
  /** "Cão médio": para a mensagem de vazio. */
  petRotulo: string | null
  rolar: boolean
  /** Os cartões numa grade que desce (a tela Serviços) em vez do carrossel do Início. */
  grade?: boolean
  onAlternar: (id: string) => void
}) {
  const marcados = pedido?.ok ? pedido.servicos.filter((s) => escolhidos.includes(s.id)) : []
  return (
    <Bloco id="servicos" title="Qual serviço?" hint="Pode escolher mais de um." rolar={rolar}>
      {pedido === null ? (
        <Carregando altura="13rem" />
      ) : !pedido.ok ? (
        <ConsultaFalhou message={pedido.message} onTentar={tentar} />
      ) : pedido.servicos.length === 0 ? (
        <p className="af-cl-casc__empty" role="status">
          {petRotulo ? `Nenhum serviço para ${petRotulo} agora. Fale com a loja.` : 'Nenhum serviço agora. Fale com a loja.'}
        </p>
      ) : (
        <>
          {grade ? (
            <div className="af-cl-svcpicks" role="group" aria-label="Serviços">
              {pedido.servicos.map((s) => (
                <CartaoServico key={s.id} s={s} marcado={escolhidos.includes(s.id)} onAlternar={() => onAlternar(s.id)} />
              ))}
            </div>
          ) : (
            <Carrossel label="Serviços" variant="card" items={pedido.servicos.map((s) => ({ key: s.id, label: s.name, content: <CartaoServico s={s} marcado={escolhidos.includes(s.id)} onAlternar={() => onAlternar(s.id)} /> }))} />
          )}
          {marcados.length > 0 && !grade ? (
            <p className="af-cl-casc__soma af-tabular" aria-live="polite">
              {somaDosServicos(marcados)}
            </p>
          ) : null}
        </>
      )}
    </Bloco>
  )
}
