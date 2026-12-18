'use client'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Button, Checkbox, Field, Select } from '@/ui/components'
import { buscaDeCep, ROTULOS_DA_UNIDADE, UnidadeCampos } from '@/app/_lib/UnidadeCampos'
import { PainelForm } from '../../_lib/PainelForm'
import type { EstadoPainel } from '../../_lib/PainelForm'
import { consultarCepDaUnidade } from '../../configuracoes/actions'
import { salvarUnidades } from '../actions'

const MAX = 10
const buscarCep = buscaDeCep(consultarCepDaUnidade)

/** Os rótulos do resumo de erros: "Unidade 2: Nome da unidade". */
const ROTULOS = Object.fromEntries(
  Array.from({ length: MAX }, (_, i) => Object.entries(ROTULOS_DA_UNIDADE).map(([campo, rotulo]) => [`u_${i}_${campo}`, `Unidade ${i + 1}: ${rotulo}`])).flat(),
)

/** Passo "Unidades": a loja é uma só (padrão, é só continuar) ou são várias, e então cada uma entra com nome e endereço. */
export function PassoUnidades({ existentes, franquia }: { existentes: number; franquia: boolean }) {
  const inicial: EstadoPainel = {
    ok: false,
    message: null,
    fields: {},
    values: {
      multi: existentes > 0 ? 'sim' : 'nao',
      isFranchise: franquia ? 'on' : '',
    },
  }
  return (
    <PainelForm action={salvarUnidades} initial={inicial} submit="Salvar e continuar" labels={ROTULOS}>
      {(state) => <Corpo valores={state.values} erros={state.fields} existentes={existentes} />}
    </PainelForm>
  )
}

function Corpo({ valores, erros, existentes }: { valores: Record<string, string>; erros: Record<string, string>; existentes: number }) {
  const [multi, setMulti] = useState(valores.multi === 'sim')
  const [n, setN] = useState(() => Math.min(MAX, Math.max(2, Number(valores.n) || 2)))
  return (
    <>
      {/* O formulário volta ao valor inicial depois de um erro; o campo escondido leva o que está no estado. */}
      <input type="hidden" name="multi" value={multi ? 'sim' : 'nao'} />
      <Field label="Você tem mais de uma loja?">
        <Select value={multi ? 'sim' : 'nao'} onChange={(e) => setMulti(e.target.value === 'sim')}>
          <option value="nao">Não, só uma</option>
          <option value="sim">Sim, mais de uma</option>
        </Select>
      </Field>
      {multi ? (
        <>
          {existentes > 0 ? <p className="af-section__help">Você já tem {existentes === 1 ? '1 unidade' : `${existentes} unidades`}. As novas entram junto; ajuste as atuais em Configurações, Unidades.</p> : null}
          <Checkbox name="isFranchise" label="É franquia" defaultChecked={valores.isFranchise === 'on'} />
          <input type="hidden" name="n" value={String(n)} />
          <ul className="af-units__list">
            {Array.from({ length: n }, (_, i) => (
              <li key={i} className="af-units__item">
                <h3 className="af-settings__subtitle">Unidade {i + 1}</h3>
                <UnidadeCampos
                  prefixo={`u_${i}_`}
                  erros={erros}
                  buscarCep={buscarCep}
                  valores={{
                    name: valores[`u_${i}_name`] ?? '',
                    addressLine: valores[`u_${i}_addressLine`] ?? '',
                    city: valores[`u_${i}_city`] ?? '',
                    state: valores[`u_${i}_state`] ?? '',
                    postalCode: valores[`u_${i}_postalCode`] ?? '',
                    phone: valores[`u_${i}_phone`] ?? '',
                  }}
                />
              </li>
            ))}
          </ul>
          {n < MAX ? (
            <div>
              <Button variant="secondary" size="sm" icon={<Plus size={16} />} onClick={() => setN((x) => Math.min(MAX, x + 1))}>
                Adicionar unidade
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </>
  )
}
