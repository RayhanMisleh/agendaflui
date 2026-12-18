'use client'
import { useRef, useState } from 'react'
import { Field, Input, MaskedInput } from '@/ui/components'

/** O que a busca de CEP devolve: o endereço achado, ou o aviso para a pessoa digitar. */
export type RespostaDoCep = {
  address: { street: string; city: string; state: string } | null
  aviso: string | null
}
export type BuscarCep = (cep: string) => Promise<RespostaDoCep>
type AcaoDeCep = (prev: { ok: boolean; message: string | null; fields: Record<string, string>; values: Record<string, string> }, form: FormData) => Promise<{ ok: boolean; message: string | null; values: Record<string, string> }>

/** Embrulha a ação de servidor do CEP (a que cada painel tem) na busca que o formulário usa. */
export function buscaDeCep(acao: AcaoDeCep): BuscarCep {
  return async (cep) => {
    const fd = new FormData()
    fd.set('cep', cep)
    const r = await acao({ ok: false, message: null, fields: {}, values: {} }, fd)
    const v = r.values
    return r.ok ? { address: { street: v.street ?? '', city: v.city ?? '', state: v.state ?? '' }, aviso: null } : { address: null, aviso: r.message }
  }
}

export type ValoresDaUnidade = {
  name?: string
  addressLine?: string
  city?: string
  state?: string
  postalCode?: string
  phone?: string
}

export const ROTULOS_DA_UNIDADE: Record<string, string> = {
  name: 'Nome da unidade',
  addressLine: 'Endereço',
  city: 'Cidade',
  state: 'Estado',
  postalCode: 'CEP',
  phone: 'Telefone',
}

/** Os campos de uma unidade. `prefixo` separa as linhas quando há várias no mesmo formulário. */
export function UnidadeCampos({ prefixo = '', valores, erros, buscarCep }: { prefixo?: string; valores: ValoresDaUnidade; erros: Record<string, string>; buscarCep?: BuscarCep }) {
  const n = (c: string): string => `${prefixo}${c}`
  const rua = useRef<HTMLInputElement>(null)
  const cidade = useRef<HTMLInputElement>(null)
  const estado = useRef<HTMLInputElement>(null)
  const ultimo = useRef((valores.postalCode ?? '').replace(/\D/g, ''))
  const [aviso, setAviso] = useState<string | null>(null)
  const [buscando, setBuscando] = useState(false)

  /** Com os 8 números do CEP, preenche rua, cidade e estado; a pessoa confere e completa o número. */
  async function aoMudarCep(valor: string) {
    const digitos = valor.replace(/\D/g, '')
    if (buscarCep === undefined || digitos.length !== 8 || digitos === ultimo.current) return
    ultimo.current = digitos
    setBuscando(true)
    setAviso(null)
    try {
      const r = await buscarCep(digitos)
      setAviso(r.aviso)
      if (r.address !== null) {
        if (rua.current && r.address.street !== '') rua.current.value = r.address.street
        if (cidade.current) cidade.current.value = r.address.city
        if (estado.current) estado.current.value = r.address.state
      }
    } catch {
      ultimo.current = ''
      setAviso('Não deu para buscar o CEP agora. Preencha o endereço.')
    } finally {
      setBuscando(false)
    }
  }
  return (
    <>
      <Field label="Nome da unidade" hint="Como o cliente a reconhece, por exemplo Batel." error={erros[n('name')]}>
        <Input name={n('name')} defaultValue={valores.name ?? ''} maxLength={80} autoComplete="off" />
      </Field>
      <Field label="Endereço" hint="Rua e número." error={erros[n('addressLine')]}>
        <Input ref={rua} name={n('addressLine')} defaultValue={valores.addressLine ?? ''} maxLength={160} autoComplete="off" />
      </Field>
      <div className="af-formgrid">
        <Field label="CEP" hint={buscando ? 'Buscando o endereço…' : (aviso ?? undefined)} error={erros[n('postalCode')]}>
          <MaskedInput mask="cep" name={n('postalCode')} defaultValue={valores.postalCode ?? ''} onChange={(e) => void aoMudarCep(e.target.value)} />
        </Field>
        <Field label="Cidade" error={erros[n('city')]}>
          <Input ref={cidade} name={n('city')} defaultValue={valores.city ?? ''} maxLength={80} autoComplete="off" />
        </Field>
        <Field label="Estado" hint="Sigla, como PR." error={erros[n('state')]}>
          <Input ref={estado} name={n('state')} defaultValue={valores.state ?? ''} maxLength={2} autoComplete="off" />
        </Field>
        <Field label="Telefone" hint="Opcional. Com DDD." error={erros[n('phone')]}>
          <MaskedInput mask="phone" name={n('phone')} defaultValue={valores.phone ?? ''} />
        </Field>
      </div>
    </>
  )
}
