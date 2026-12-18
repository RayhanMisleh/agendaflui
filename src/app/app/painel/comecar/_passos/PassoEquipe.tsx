'use client'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Button, Checkbox, Field, Input, Select } from '@/ui/components'
import { PainelForm } from '../../_lib/PainelForm'
import type { EstadoPainel } from '../../_lib/PainelForm'
import { convidarEquipe } from '../actions'

const MAX = 5

/** Passo 6: convidar até cinco pessoas por e-mail. Opcional: sem ninguém, é só pular. */
export function PassoEquipe({ unidades }: { unidades: { id: string; name: string }[] }) {
  const inicial: EstadoPainel = { ok: false, message: null, fields: {}, values: {} }
  return (
    <PainelForm action={convidarEquipe} initial={inicial} submit="Enviar convites e continuar" anchors={{}}>
      {(state) => <Pessoas valores={state.values} erros={state.fields} unidades={unidades} />}
    </PainelForm>
  )
}

function Pessoas({ valores, erros, unidades }: { valores: Record<string, string>; erros: Record<string, string>; unidades: { id: string; name: string }[] }) {
  const [n, setN] = useState(() => Math.min(MAX, Math.max(1, Number(valores.n) || 1)))
  return (
    <>
      <p className="af-onb__lead">Cada pessoa recebe um convite por e-mail para criar a senha. Você muda o acesso depois, em Profissionais.</p>
      <input type="hidden" name="n" value={String(n)} />
      <input type="hidden" name="unidades" value={String(unidades.length)} />
      <ul className="af-onb__people">
        {Array.from({ length: n }, (_, i) => (
          <li key={i} className="af-onb__person">
            <Field label={<><span className="af-sr">Pessoa {i + 1}: </span>Nome</>} error={erros[`t_${i}_name`]}>
              <Input name={`t_${i}_name`} defaultValue={valores[`t_${i}_name`] ?? ''} maxLength={80} autoComplete="off" />
            </Field>
            <Field label={<><span className="af-sr">Pessoa {i + 1}: </span>E-mail</>} error={erros[`t_${i}_email`]}>
              <Input name={`t_${i}_email`} type="email" inputMode="email" defaultValue={valores[`t_${i}_email`] ?? ''} autoComplete="off" />
            </Field>
            <Field label={<><span className="af-sr">Pessoa {i + 1}: </span>Papel</>}>
              <Select name={`t_${i}_role`} defaultValue={valores[`t_${i}_role`] === 'MANAGER' ? 'MANAGER' : 'PROFESSIONAL'}>
                <option value="PROFESSIONAL">Profissional</option>
                <option value="MANAGER">Gerente</option>
              </Select>
            </Field>
            {unidades.length > 0 ? (
              <fieldset className="af-onb__units">
                <legend>Atende em</legend>
                {unidades.map((u) => {
                  const marcadas = (valores[`t_${i}_units`] ?? '').split(',').filter((x) => x !== '')
                  return <Checkbox key={u.id} name={`t_${i}_units`} value={u.id} label={u.name} defaultChecked={marcadas.length === 0 || marcadas.includes(u.id)} />
                })}
              </fieldset>
            ) : null}
          </li>
        ))}
      </ul>
      {n < MAX ? (
        <div>
          <Button variant="secondary" size="sm" icon={<Plus size={16} />} onClick={() => setN((x) => Math.min(MAX, x + 1))}>
            Adicionar pessoa
          </Button>
        </div>
      ) : null}
    </>
  )
}
