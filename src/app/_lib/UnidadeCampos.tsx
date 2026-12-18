'use client'
import { Field, Input, MaskedInput } from '@/ui/components'

export type ValoresDaUnidade = { name?: string; addressLine?: string; city?: string; state?: string; postalCode?: string; phone?: string }

export const ROTULOS_DA_UNIDADE: Record<string, string> = {
  name: 'Nome da unidade',
  addressLine: 'Endereço',
  city: 'Cidade',
  state: 'Estado',
  postalCode: 'CEP',
  phone: 'Telefone',
}

/** Os campos de uma unidade. `prefixo` separa as linhas quando há várias no mesmo formulário. */
export function UnidadeCampos({ prefixo = '', valores, erros }: { prefixo?: string; valores: ValoresDaUnidade; erros: Record<string, string> }) {
  const n = (c: string): string => `${prefixo}${c}`
  return (
    <>
      <Field label="Nome da unidade" hint="Como o cliente a reconhece, por exemplo Batel." error={erros[n('name')]}>
        <Input name={n('name')} defaultValue={valores.name ?? ''} maxLength={80} autoComplete="off" />
      </Field>
      <Field label="Endereço" hint="Rua e número." error={erros[n('addressLine')]}>
        <Input name={n('addressLine')} defaultValue={valores.addressLine ?? ''} maxLength={160} autoComplete="off" />
      </Field>
      <div className="af-formgrid">
        <Field label="CEP" error={erros[n('postalCode')]}>
          <MaskedInput mask="cep" name={n('postalCode')} defaultValue={valores.postalCode ?? ''} />
        </Field>
        <Field label="Cidade" error={erros[n('city')]}>
          <Input name={n('city')} defaultValue={valores.city ?? ''} maxLength={80} autoComplete="off" />
        </Field>
        <Field label="Estado" hint="Sigla, como PR." error={erros[n('state')]}>
          <Input name={n('state')} defaultValue={valores.state ?? ''} maxLength={2} autoComplete="off" />
        </Field>
        <Field label="Telefone" hint="Opcional. Com DDD." error={erros[n('phone')]}>
          <MaskedInput mask="phone" name={n('phone')} defaultValue={valores.phone ?? ''} />
        </Field>
      </div>
    </>
  )
}
