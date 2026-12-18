'use client'
import { useActionState, useState } from 'react'
import { CalendarCheck } from 'lucide-react'
import { Button, FormErrors, Textarea } from '@/ui/components'
import { formatMoney } from '@/ui/format'
import { ESTADO_VAZIO, type EstadoCliente } from '../../../_lib/estado'
import type { UnitBrief } from '@/server/domain/units/units'
import { Bloco } from './Bloco'

export type ResumoDoAgendamento = {
  pet: string | null
  servicos: { name: string; priceCents: number }[]
  totalCents: number | null
  profissional: string
  quando: string
  /** Só em conta de várias unidades. */
  unidade: UnitBrief | null
}

/** O resumo do que vai ser marcado (ou remarcado), o recado opcional recolhido e o botão que grava. */
export function BlocoResumo({
  action,
  hidden,
  repetidos,
  resumo,
  note,
  onNote,
  remarcar,
}: {
  action: (prev: EstadoCliente, form: FormData) => Promise<EstadoCliente>
  hidden: Record<string, string>
  repetidos: { name: string; values: string[] }
  resumo: ResumoDoAgendamento
  note: string
  onNote: (t: string) => void
  remarcar: boolean
}) {
  const [state, formAction, pending] = useActionState(action, ESTADO_VAZIO)
  const [recadoAberto] = useState(note !== '')
  return (
    <Bloco id="resumo" title={remarcar ? 'Confirmar remarcação' : 'Tudo certo?'}>
      <form action={formAction} className="af-cl-form" noValidate>
        {Object.entries(hidden).map(([nome, valor]) => (
          <input key={nome} type="hidden" name={nome} value={valor} />
        ))}
        {repetidos.values.map((v) => (
          <input key={v} type="hidden" name={repetidos.name} value={v} />
        ))}
        <dl className="af-cl-casc__summary">
          {resumo.pet ? (
            <div className="af-cl-casc__row">
              <dt>Pet</dt>
              <dd>{resumo.pet}</dd>
            </div>
          ) : null}
          {resumo.servicos.length > 0 ? (
            <div className="af-cl-casc__row">
              <dt>Serviços</dt>
              <dd>
                {resumo.servicos.map((s) => (
                  <span key={s.name} className="af-cl-casc__line">
                    <span>{s.name}</span>
                    <span className="af-tabular">{formatMoney(s.priceCents)}</span>
                  </span>
                ))}
              </dd>
            </div>
          ) : null}
          {resumo.unidade ? (
            <div className="af-cl-casc__row">
              <dt>Onde</dt>
              <dd>
                {resumo.unidade.name}
                {resumo.unidade.addressLabel !== '' ? (
                  <>
                    <br />
                    <span className="af-cl-casc__sub">{resumo.unidade.addressLabel}</span>
                  </>
                ) : null}
              </dd>
            </div>
          ) : null}
          <div className="af-cl-casc__row">
            <dt>Com</dt>
            <dd>{resumo.profissional}</dd>
          </div>
          <div className="af-cl-casc__row">
            <dt>Quando</dt>
            <dd>{resumo.quando}</dd>
          </div>
          {resumo.totalCents !== null ? (
            <div className="af-cl-casc__row">
              <dt>Total</dt>
              <dd className="af-tabular">
                <strong>{formatMoney(resumo.totalCents)}</strong>
              </dd>
            </div>
          ) : null}
        </dl>
        {remarcar ? null : (
          <details className="af-cl-casc__note" open={recadoAberto}>
            <summary>Deixar um recado para a loja</summary>
            <label htmlFor="recado" className="af-sr">
              Recado para a loja
            </label>
            <Textarea id="recado" name="customerNote" rows={3} maxLength={500} value={note} onChange={(e) => onNote(e.target.value)} placeholder="Opcional" />
          </details>
        )}
        {state.ok ? null : <FormErrors message={state.message} fields={state.fields} />}
        <Button type="submit" variant="primary" size="lg" loading={pending} icon={<CalendarCheck size={18} />}>
          {remarcar ? 'Remarcar para este horário' : 'Confirmar horário'}
        </Button>
      </form>
    </Bloco>
  )
}
