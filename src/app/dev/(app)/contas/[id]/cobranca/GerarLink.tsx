'use client'
import { useActionState, useState } from 'react'
import type { PlanView } from '@/server/domain/platform/billing/plans'
import { maskDocument } from '@/shared/masks'
import { adjustDueDate, dueDateAdjustedNotice, isLocalDate } from '@/server/time'
import { Button, Card, ChoiceCard, EmptyHint, Field, FormErrors, Input, MoneyField } from '@/ui/components'
import { formatLocalDate } from '@/ui/format'
import { formatMoneyInput } from '@/ui/money'
import { resumoDoPlano } from '../../../_lib/planos'
import { estadoInicial } from '../forms'
import type { AcaoConta } from '../forms'
import { ROTULOS_COBRANCA, useAvisando } from './Folha'

export type DadosLink = {
  /** Versão da conta, que o plano anexado e a gravação do documento conferem. */
  businessVersion: number
  /** Documento já cadastrado (só dígitos ou CNPJ alfanumérico); `null` pede o documento no formulário. */
  document: string | null
  owner: { name: string; email: string; phone: string | null } | null
  /** Os planos ativos e, se desativado, o que já está anexado. */
  plans: PlanView[]
  attachedPlanId: string | null
  /** Primeiro vencimento sugerido (`AAAA-MM-DD`), ou vazio. */
  suggestedDueDate: string
  /** Em teste grátis: o dia em que a cobrança começa (o primeiro vencimento não vem antes). */
  trialEndsOn: string | null
}

/** Aviso de dia útil para a data digitada, ou `null` (data incompleta, no passado ou já em dia útil). */
function avisoDeDiaUtil(data: string): string | null {
  if (!isLocalDate(data)) return null
  return dueDateAdjustedNotice(data, adjustDueDate(data).date)
}

/** O plano da conta: cartões de rádio com os ativos e "Definir depois". Só grava ao salvar. */
function PlanoDaConta({ dados, acao, escolhido, onEscolher }: { dados: DadosLink; acao: AcaoConta; escolhido: string; onEscolher: (id: string) => void }) {
  const comAviso = useAvisando(acao)
  const [state, formAction, pending] = useActionState(comAviso, estadoInicial({ version: String(dados.businessVersion) }))
  return (
    <Card as="section" aria-labelledby="plano-titulo">
      <h2 id="plano-titulo" className="af-section__title">
        Plano da conta
      </h2>
      <form action={formAction} className="af-acctform" noValidate>
        <input type="hidden" name="version" value={dados.businessVersion} />
        <FormErrors message={state.ok ? null : state.message} fields={state.fields} labels={ROTULOS_COBRANCA} />
        <div className="af-cl-choices" role="radiogroup" aria-label="Plano da conta">
          {dados.plans.map((p) => (
            <ChoiceCard
              key={p.id}
              type="radio"
              name="planId"
              value={p.id}
              checked={escolhido === p.id}
              onChange={onEscolher}
              title={p.name}
              detail={`${resumoDoPlano(p)}${p.active ? '' : '. Plano desativado'}`}
              disabled={!p.active && p.id !== dados.attachedPlanId}
            />
          ))}
          <ChoiceCard type="radio" name="planId" value="" checked={escolhido === ''} onChange={onEscolher} title="Definir depois" detail="A conta fica sem plano por enquanto." />
        </div>
        <div className="af-acctform__foot">
          <Button type="submit" variant="secondary" loading={pending} disabled={escolhido === (dados.attachedPlanId ?? '')}>
            Salvar plano
          </Button>
        </div>
      </form>
    </Card>
  )
}

/** Sem cobrança: o plano da conta e, com plano, valor, primeiro vencimento e o botão que gera o link de cobrança. */
export function GerarLink({ dados, anexar, ativar }: { dados: DadosLink; anexar: AcaoConta; ativar: AcaoConta }) {
  // A escolha marcada é a única fonte do plano: o link é gerado com ela, salva ou não (a ativação anexa o plano à conta).
  const [escolhido, setEscolhido] = useState(dados.attachedPlanId ?? '')
  const plano = dados.plans.find((p) => p.id === escolhido) ?? null
  return (
    <>
      <PlanoDaConta dados={dados} acao={anexar} escolhido={escolhido} onEscolher={setEscolhido} />
      {plano === null ? (
        <Card as="section">
          <EmptyHint>Escolha um plano para gerar o link de cobrança desta conta.</EmptyHint>
        </Card>
      ) : !plano.active ? (
        <Card as="section">
          <EmptyHint>Este plano está desativado. Escolha outro para gerar o link.</EmptyHint>
        </Card>
      ) : (
        <Cobranca key={`${plano.id}-${plano.version}-${dados.suggestedDueDate}`} dados={dados} plano={plano} acao={ativar} />
      )}
    </>
  )
}

function Cobranca({ dados, plano, acao }: { dados: DadosLink; plano: PlanView; acao: AcaoConta }) {
  const comAviso = useAvisando(acao)
  const [state, formAction, pending] = useActionState(comAviso, estadoInicial({ version: String(dados.businessVersion), planId: plano.id, planVersion: String(plano.version) }))
  const [vencimento, setVencimento] = useState(dados.suggestedDueDate)
  const [documento, setDocumento] = useState('')
  // Antes do fim do teste o servidor recusa a data: não faz sentido falar do dia útil dela.
  const aviso = dados.trialEndsOn !== null && vencimento < dados.trialEndsOn ? null : avisoDeDiaUtil(vencimento)
  return (
    <Card as="section" aria-labelledby="ativar-titulo">
      <h2 id="ativar-titulo" className="af-section__title">
        Link de cobrança
      </h2>
      <p className="af-integration__help" data-testid="plano-do-link">
        Plano {plano.name}: {resumoDoPlano(plano)}.
      </p>
      <p className="af-integration__help">
        O Asaas cobra {plano.cycle === 'YEARLY' ? 'uma vez por ano' : 'um mês por vez'}, sempre no mesmo dia. Você manda o link para a loja pagar.
      </p>
      <form action={formAction} className="af-acctform" noValidate>
        <input type="hidden" name="version" value={dados.businessVersion} />
        <input type="hidden" name="planId" value={plano.id} />
        <input type="hidden" name="planVersion" value={plano.version} />
        <FormErrors message={state.ok ? null : state.message} fields={state.fields} labels={ROTULOS_COBRANCA} />
        <div className="af-wizard__grid">
        <Field label="Valor (R$)" hint="Vem do plano. Mude só se combinou outro valor com esta loja." error={state.fields.value}>
          <MoneyField name="value" defaultValue={formatMoneyInput(plano.valueCents)} />
        </Field>
        <Field label="Primeiro vencimento" hint={`${dados.trialEndsOn === null ? '' : `A partir de ${formatLocalDate(dados.trialEndsOn)}, quando o teste grátis acaba. `}O dia dele vira o dia fixo da cobrança (de 1 a 28).`} error={state.fields.dueDate}>
          <Input type="date" name="dueDate" min={dados.trialEndsOn ?? undefined} value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
        </Field>
        </div>
        {aviso ? (
          <p role="status" className="af-integration__help">
            {aviso}
          </p>
        ) : null}
        {dados.document === null ? (
          <Field label="CPF ou CNPJ" hint="A conta ainda não tem documento. Ele é gravado nos dados da conta ao gerar o link." error={state.fields.document}>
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
            Gerar link de cobrança
          </Button>
        </div>
      </form>
    </Card>
  )
}
