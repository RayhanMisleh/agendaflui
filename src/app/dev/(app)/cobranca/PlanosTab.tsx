'use client'
import { useActionState, useState } from 'react'
import type { PlanView } from '@/server/domain/platform/billing/plans'
import { METHOD_LABEL } from '@/server/domain/platform/billing/methods'
import { Button, Card, ConfirmDialog, EmptyState, Field, Input, MoneyField, Select, StatusBadge, Textarea } from '@/ui/components'
import { formatMoneyInput } from '@/ui/money'
import { fidelidadeDoPlano, precoDoPlano } from '../_lib/planos'
import { estadoInicial } from '../contas/[id]/forms'
import type { AcaoConta } from '../contas/[id]/forms'
import { FolhaForm, useAvisando } from '../contas/[id]/cobranca/Folha'

export type AcoesPlanos = { criar: AcaoConta; editar: AcaoConta; situacao: AcaoConta; apagar: AcaoConta }

const FORMAS = Object.entries(METHOD_LABEL)

function Campos({ plano, fields }: { plano: PlanView | null; fields: Record<string, string> }) {
  return (
    <>
      <Field label="Nome" error={fields.name}>
        <Input name="name" defaultValue={plano?.name ?? ''} maxLength={60} autoComplete="off" />
      </Field>
      <Field label="Descrição" hint="Aparece no cartão do plano. Opcional." error={fields.description}>
        <Textarea name="description" defaultValue={plano?.description ?? ''} maxLength={200} rows={2} />
      </Field>
      <Field label="Valor (R$)" error={fields.value}>
        <MoneyField name="value" defaultValue={plano === null ? '' : formatMoneyInput(plano.valueCents)} />
      </Field>
      <Field label="Ciclo" error={fields.cycle}>
        <Select name="cycle" defaultValue={plano?.cycle ?? 'MONTHLY'}>
          <option value="MONTHLY">Mensal (cobra todo mês)</option>
          <option value="YEARLY">Anual (cobra uma vez por ano)</option>
        </Select>
      </Field>
      <Field label="Forma de pagamento" hint="Cartão é pago na fatura do Asaas: nunca recebemos dado de cartão." error={fields.method}>
        <Select name="method" defaultValue={plano?.method ?? 'PIX_CARD'}>
          {FORMAS.map(([valor, rotulo]) => (
            <option key={valor} value={valor}>
              {rotulo}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Fidelidade (meses)" hint="0 é sem fidelidade. Até 36." error={fields.commitmentMonths}>
        <Input name="commitmentMonths" type="number" min={0} max={36} step={1} inputMode="numeric" defaultValue={String(plano?.commitmentMonths ?? 0)} />
      </Field>
    </>
  )
}

function Situacao({ plano, acao }: { plano: PlanView; acao: AcaoConta }) {
  const comAviso = useAvisando(acao)
  const [state, formAction, pending] = useActionState(comAviso, estadoInicial({}))
  return (
    <form action={formAction}>
      <input type="hidden" name="planId" value={plano.id} />
      <input type="hidden" name="version" value={plano.version} />
      <input type="hidden" name="active" value={plano.active ? 'false' : 'true'} />
      <Button type="submit" variant="secondary" size="sm" loading={pending}>
        {plano.active ? 'Desativar' : 'Ativar'}
      </Button>
      {state.message && !state.ok ? <p role="alert" className="af-integration__help">{state.message}</p> : null}
    </form>
  )
}

function CartaoDoPlano({ plano, acoes }: { plano: PlanView; acoes: AcoesPlanos }) {
  const [editando, setEditando] = useState(false)
  const [apagando, setApagando] = useState(false)
  const comAviso = useAvisando(acoes.apagar, () => setApagando(false))
  return (
    <Card as="article" className="af-plan" aria-labelledby={`plano-${plano.id}`}>
      <div className="af-plan__head">
        <h3 id={`plano-${plano.id}`} className="af-plan__name">
          {plano.name}
        </h3>
        <StatusBadge tone={plano.active ? 'done' : 'neutral'}>{plano.active ? 'Ativo' : 'Desativado'}</StatusBadge>
      </div>
      <p className="af-plan__price">{precoDoPlano(plano)}</p>
      {plano.description === null ? null : <p className="af-integration__help">{plano.description}</p>}
      <ul className="af-plan__facts">
        <li>{METHOD_LABEL[plano.method]}</li>
        <li>{fidelidadeDoPlano(plano.commitmentMonths)}</li>
        <li>{plano.accounts === 1 ? '1 conta usa' : `${plano.accounts} contas usam`}</li>
      </ul>
      <div className="af-actions">
        <Button variant="secondary" size="sm" onClick={() => setEditando(true)}>
          Editar
        </Button>
        <Situacao plano={plano} acao={acoes.situacao} />
        <Button variant="ghost" size="sm" onClick={() => setApagando(true)}>
          Apagar
        </Button>
      </div>
      <FolhaForm open={editando} onClose={() => setEditando(false)} title={`Editar ${plano.name}`} action={acoes.editar} hidden={{ planId: plano.id, version: String(plano.version) }} rotulo="Salvar plano">
        {(state) => <Campos plano={plano} fields={state.fields} />}
      </FolhaForm>
      <ConfirmDialog
        open={apagando}
        onClose={() => setApagando(false)}
        title={`Apagar ${plano.name}`}
        description="O plano some da lista. Plano com conta anexada ou cobrança ligada não pode ser apagado: desative-o."
        action={comAviso}
        initialState={estadoInicial({})}
        confirmLabel="Apagar plano"
        cancelLabel="Manter plano"
        hidden={{ planId: plano.id }}
      />
    </Card>
  )
}

/** A aba Planos: as abas com o botão "Novo plano" na mesma linha e um cartão por plano. */
export function PlanosTab({ planos, acoes, abas }: { planos: PlanView[]; acoes: AcoesPlanos; abas: React.ReactNode }) {
  const [criando, setCriando] = useState(false)
  return (
    <>
      <div className="af-tabsrow">
        <div className="af-tabsrow__tabs">{abas}</div>
        <Button variant="primary" size="sm" onClick={() => setCriando(true)}>
          Novo plano
        </Button>
      </div>
      {planos.length === 0 ? (
        <EmptyState title="Nenhum plano ainda" description="Crie um plano para escolher na conta e gerar o link de cobrança." />
      ) : (
        <div className="af-plans">
          {planos.map((p) => (
            <CartaoDoPlano key={p.id} plano={p} acoes={acoes} />
          ))}
        </div>
      )}
      <FolhaForm open={criando} onClose={() => setCriando(false)} title="Novo plano" action={acoes.criar} rotulo="Criar plano">
        {(state) => <Campos plano={null} fields={state.fields} />}
      </FolhaForm>
    </>
  )
}
