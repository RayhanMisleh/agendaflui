'use client'
import { useActionState, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button, Dialog, FormErrors, useToast } from '@/ui/components'
import { estadoInicial } from '../forms'
import type { AcaoConta, EstadoConta } from '../forms'

/** Nome legível de cada campo da aba, para a lista de erros no alto dos formulários. */
export const ROTULOS_COBRANCA: Record<string, string> = {
  value: 'Valor',
  dueDate: 'Vencimento',
  paymentDate: 'Data do recebimento',
  document: 'CPF ou CNPJ',
  planId: 'Plano',
  trial: 'Teste grátis',
  trialDate: 'Último dia grátis',
  name: 'Nome',
  description: 'Descrição',
  cycle: 'Ciclo',
  method: 'Forma de pagamento',
  commitmentMonths: 'Fidelidade',
  version: 'Versão',
}

/**
 * Envolve a ação: quando dá certo, avisa na tela (o diálogo fecha e a página recarrega, então a frase de sucesso, como o aviso
 * de dia útil, só sobreviveria no aviso flutuante) e deixa quem chamou fechar o diálogo.
 */
export function useAvisando(action: AcaoConta, depois?: () => void): AcaoConta {
  const toast = useToast()
  const ref = useRef(depois)
  useEffect(() => {
    ref.current = depois
  })
  return useMemo<AcaoConta>(
    () => async (prev, fd) => {
      const r = await action(prev, fd)
      if (r.ok) {
        if (r.message) toast({ tone: 'success', message: r.message })
        ref.current?.()
      }
      return r
    },
    [action, toast],
  )
}

function Corpo({
  action,
  onClose,
  hidden,
  rotulo,
  perigo,
  children,
}: {
  action: AcaoConta
  onClose: () => void
  hidden: Record<string, string>
  rotulo: string
  perigo: boolean
  children: (state: EstadoConta) => ReactNode
}) {
  const envolvida = useAvisando(action, onClose)
  const [state, formAction, pending] = useActionState(envolvida, estadoInicial(hidden))
  return (
    <form action={formAction} className="af-acctform" noValidate>
      {Object.entries(hidden).map(([nome, valor]) => (
        <input key={nome} type="hidden" name={nome} value={valor} />
      ))}
      <FormErrors message={state.message} fields={state.fields} labels={ROTULOS_COBRANCA} />
      {children(state)}
      <div className="af-acctform__foot">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant={perigo ? 'danger' : 'primary'} loading={pending}>
          {rotulo}
        </Button>
      </div>
    </form>
  )
}

/**
 * Formulário em folha: o conteúdo só existe com a folha aberta (reabrir começa do zero). Os valores digitados ficam em
 * quem desenha os campos (`children`), que recebem o estado devolvido pela ação (erros por campo).
 */
export function FolhaForm({
  open,
  onClose,
  title,
  action,
  hidden = {},
  rotulo,
  perigo = false,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  action: AcaoConta
  hidden?: Record<string, string>
  rotulo: string
  perigo?: boolean
  children: (state: EstadoConta) => ReactNode
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <Corpo action={action} onClose={onClose} hidden={hidden} rotulo={rotulo} perigo={perigo}>
        {children}
      </Corpo>
    </Dialog>
  )
}
