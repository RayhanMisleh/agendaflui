'use client'
import { useActionState, useState } from 'react'
import type { BillingMethod } from '@/server/db/generated/client'
import { maskDocument } from '@/shared/masks'
import { adjustDueDate, dueDateAdjustedNotice, isLocalDate } from '@/server/time'
import { Button, Card, Field, FormErrors, Input, MoneyField, Select } from '@/ui/components'
import { formatMoneyInput } from '@/ui/money'
import { estadoInicial } from '../forms'
import type { AcaoConta } from '../forms'
import { ROTULOS_COBRANCA, useAvisando } from './Folha'

export type DadosAtivacao = {
  /** Versão da conta, que a gravação do documento confere. */
  businessVersion: number
  /** Documento já cadastrado (só dígitos ou CNPJ alfanumérico); `null` pede o documento no formulário. */
  document: string | null
  owner: { name: string; email: string; phone: string | null } | null
  defaults: { valueCents: number | null; dueDay: number | null; method: BillingMethod | null }
  /** Primeiro vencimento sugerido a partir do dia padrão (`AAAA-MM-DD`), ou vazio. */
  suggestedDueDate: string
}

/** Aviso de dia útil para a data digitada, ou `null` (data incompleta, no passado ou já em dia útil). */
function avisoDeDiaUtil(data: string): string | null {
  if (!isLocalDate(data)) return null
  return dueDateAdjustedNotice(data, adjustDueDate(data).date)
}

/** Sem mensalidade: valor, primeiro vencimento (o dia dele vira o dia fixo), forma, documento e contato conferidos. */
export function AtivarMensalidade({ dados, acao }: { dados: DadosAtivacao; acao: AcaoConta }) {
  const comAviso = useAvisando(acao)
  const [state, formAction, pending] = useActionState(comAviso, estadoInicial({ version: String(dados.businessVersion) }))
  const [vencimento, setVencimento] = useState(dados.suggestedDueDate)
  const [forma, setForma] = useState<string>(dados.defaults.method ?? 'PIX')
  const [documento, setDocumento] = useState('')
  const aviso = avisoDeDiaUtil(vencimento)
  return (
    <Card as="section" className="af-keycard" aria-labelledby="ativar-titulo">
      <h2 id="ativar-titulo" className="af-keycard__name">
        Ativar mensalidade
      </h2>
      <p className="af-integration__help">A loja ainda não tem mensalidade. O Asaas gera um mês por vez, sempre no mesmo dia, e você acompanha tudo aqui.</p>
      <form action={formAction} className="af-acctform" noValidate>
        <input type="hidden" name="version" value={dados.businessVersion} />
        <FormErrors message={state.message} fields={state.fields} labels={ROTULOS_COBRANCA} />
        <Field label="Valor (R$)" error={state.fields.value}>
          <MoneyField name="value" defaultValue={dados.defaults.valueCents === null ? '' : formatMoneyInput(dados.defaults.valueCents)} />
        </Field>
        <Field label="Primeiro vencimento" hint="O dia dele vira o dia fixo de todo mês (de 1 a 28)." error={state.fields.dueDate}>
          <Input type="date" name="dueDate" value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
        </Field>
        {aviso ? (
          <p role="status" className="af-integration__help">
            {aviso}
          </p>
        ) : null}
        <Field label="Forma de pagamento" error={state.fields.method}>
          <Select name="method" value={forma} onChange={(e) => setForma(e.target.value)}>
            <option value="PIX">Pix</option>
            <option value="BOLETO">Boleto</option>
            <option value="PIX_BOLETO">Boleto com Pix</option>
          </Select>
        </Field>
        {dados.document === null ? (
          <Field label="CPF ou CNPJ" hint="A conta ainda não tem documento. Ele é gravado nos dados da conta ao ativar." error={state.fields.document}>
            <Input name="document" inputMode="text" autoComplete="off" value={documento} onChange={(e) => setDocumento(maskDocument(e.target.value))} />
          </Field>
        ) : (
          <p className="af-integration__help">CPF ou CNPJ da conta: {maskDocument(dados.document)}</p>
        )}
        <p className="af-integration__help">
          {dados.owner === null
            ? 'A conta não tem dono ativo: o Asaas recebe o e-mail e o telefone da própria conta.'
            : `Contato enviado ao Asaas: ${dados.owner.name}, ${dados.owner.email}${dados.owner.phone ? `, ${dados.owner.phone}` : ''}.`}
        </p>
        <div className="af-acctform__foot">
          <Button type="submit" variant="primary" loading={pending}>
            Ativar mensalidade
          </Button>
        </div>
      </form>
    </Card>
  )
}
