'use client'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { METHOD_LABEL } from '@/server/domain/platform/billing/methods'
import type { BillingSubscriptionStatus } from '@/server/db/generated/client'
import type { BusinessBilling } from '@/server/domain/platform/billing/queries'
import { formatDateTime } from '@/server/time'
import { Button, Card, Checkbox, ConfirmDialog, CopyButton, EmptyHint, Field, LinkButton, MoneyField, StatusDot } from '@/ui/components'
import type { StateTone } from '@/ui/components'
import { formatLocalDate, formatMoney, shortDate } from '@/ui/format'
import { formatMoneyInput } from '@/ui/money'
import { estadoInicial } from '../forms'
import type { AcaoConta } from '../forms'
import { FolhaForm, useAvisando } from './Folha'

const FUSO = 'America/Sao_Paulo'

/** As ações da cobrança, já com o id da conta ligado no servidor pela página. */
export type AcoesMensalidade = { alterarValor: AcaoConta; cancelar: AcaoConta }

type Mensalidade = NonNullable<BusinessBilling['subscription']>

const SITUACAO_ASSINATURA: Record<BillingSubscriptionStatus, { tone: StateTone; label: string }> = {
  CREATING: { tone: 'warning', label: 'Ativação em andamento' },
  ACTIVE: { tone: 'success', label: 'Ativa' },
  CANCELED: { tone: 'neutral', label: 'Cancelada' },
  CANCEL_FAILED: { tone: 'danger', label: 'Cancelamento pendente' },
}

/** A linha do tempo mostra as mais recentes; as outras ficam recolhidas. */
const LINHAS_VISIVEIS = 8

const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`

/** "Em dia", "vence em X dias", "vencida há X dias", "em teste até DD/MM" ou "teste acabou". */
export function textoDaSituacao(s: BusinessBilling['situation']): string {
  if (s.kind === 'overdue') return `Vencida há ${plural(s.days ?? 0, 'dia', 'dias')}`
  if (s.kind === 'due_soon') {
    if (s.days === 0) return 'Vence hoje'
    return `Vence em ${plural(s.days ?? 0, 'dia', 'dias')}`
  }
  if (s.kind === 'trial') return `Em teste até ${shortDate(s.lastFreeDay)}`
  if (s.kind === 'trial_ended') return 'Teste acabou'
  return s.kind === 'ok' ? 'Em dia' : 'Sem cobrança'
}

export const TOM_DA_SITUACAO: Record<BusinessBilling['situation']['kind'], StateTone> = { ok: 'success', due_soon: 'warning', overdue: 'danger', none: 'neutral', trial: 'success', trial_ended: 'warning' }

function CamposValor({ mensalidade, fields }: { mensalidade: Mensalidade; fields: Record<string, string> }) {
  const [emAberto, setEmAberto] = useState(true)
  return (
    <>
      <Field label="Novo valor (R$)" error={fields.value}>
        <MoneyField name="value" defaultValue={formatMoneyInput(mensalidade.valueCents)} />
      </Field>
      {emAberto ? <input type="hidden" name="applyToOpen" value="on" /> : null}
      <Checkbox checked={emAberto} onChange={(e) => setEmAberto(e.target.checked)} label="Valer também para os meses em aberto" />
    </>
  )
}

function Linha({ at, label }: { at: Date; label: string }) {
  return (
    <li>
      <span className="af-integration__help">{formatDateTime(at, FUSO)}</span> {label}
    </li>
  )
}

/** Com cobrança: o cartão do link, o plano e as condições, e a linha do tempo. */
export function MensalidadeAtiva({ dados, acoes, meses }: { dados: BusinessBilling; acoes: AcoesMensalidade; meses?: ReactNode }) {
  const mensalidade = dados.subscription
  const [valor, setValor] = useState(false)
  const [cancelar, setCancelar] = useState(false)
  const comAviso = useAvisando(acoes.cancelar, () => setCancelar(false))
  if (mensalidade === null) return null
  const situacao = SITUACAO_ASSINATURA[mensalidade.status]
  const ativa = mensalidade.status === 'ACTIVE'
  const fidelidade = mensalidade.commitmentActive && mensalidade.commitmentUntil !== null
  return (
    <>
      <Card as="section" aria-labelledby="mensalidade-titulo">
        <div className="af-card__head">
          <h2 id="mensalidade-titulo" className="af-section__title">
            Link de cobrança
          </h2>
          <StatusDot tone={situacao.tone} label={situacao.label} />
        </div>
        {dados.alertCancelFailed ? (
          <p role="alert" className="af-formerrors">
            O Asaas não confirmou o cancelamento desta cobrança. A rotina diária tenta de novo. Até lá, não dá para gerar outra.
          </p>
        ) : null}
        {mensalidade.status === 'CREATING' ? <p className="af-integration__help">A ativação está em andamento. Recarregue a página em instantes.</p> : null}
        {!dados.settingsConnected ? <p className="af-integration__help">O Asaas não está conectado. Conecte em Configurações, Asaas para alterar a cobrança.</p> : null}
        {dados.publicUrl === null ? null : (
          <div className="af-integration__url">
            <code>{dados.publicUrl}</code>
            <CopyButton text={dados.publicUrl} label="Copiar link" variant="secondary" />
            <LinkButton href={dados.publicUrl} variant="secondary" size="sm" external>
              Abrir página
            </LinkButton>
          </div>
        )}
        <dl className="af-facts">
          <div>
            <dt>Plano</dt>
            <dd>{mensalidade.planName ?? 'Sem plano (cobrança antiga)'}</dd>
          </div>
          <div>
            <dt>Valor</dt>
            <dd>
              {formatMoney(mensalidade.valueCents)}
              {mensalidade.cycle === 'YEARLY' ? ' por ano' : ' /mês'}
            </dd>
          </div>
          <div>
            <dt>Forma de pagamento</dt>
            <dd>{METHOD_LABEL[mensalidade.method]}</dd>
          </div>
          <div>
            <dt>Próximo vencimento</dt>
            <dd>{mensalidade.nextDueDate === null ? 'Nenhum em aberto' : formatLocalDate(mensalidade.nextDueDate)}</dd>
          </div>
          {mensalidade.commitmentMonths > 0 && mensalidade.commitmentUntil !== null ? (
            <div>
              <dt>Fidelidade</dt>
              <dd>Até {formatLocalDate(mensalidade.commitmentUntil)}</dd>
            </div>
          ) : null}
          <div>
            <dt>Situação</dt>
            <dd>
              <StatusDot tone={TOM_DA_SITUACAO[dados.situation.kind]} label={textoDaSituacao(dados.situation)} />
            </dd>
          </div>
        </dl>
        {ativa ? (
          <>
            <p className="af-integration__help">Para trocar o plano, cancele esta cobrança e gere outra.</p>
            <div className="af-actions">
              <Button variant="secondary" onClick={() => setValor(true)}>
                Alterar valor
              </Button>
              <Button variant="secondary" className="af-button--perigo" onClick={() => setCancelar(true)}>
                Cancelar cobrança
              </Button>
            </div>
          </>
        ) : null}
      </Card>
      <FolhaForm
        open={valor}
        onClose={() => setValor(false)}
        title="Alterar o valor da cobrança"
        action={acoes.alterarValor}
        hidden={{ version: String(mensalidade.version) }}
        rotulo="Salvar valor"
      >
        {(state) => <CamposValor mensalidade={mensalidade} fields={state.fields} />}
      </FolhaForm>
      <ConfirmDialog
        open={cancelar}
        onClose={() => setCancelar(false)}
        title="Cancelar a cobrança"
        description={`${fidelidade ? `Atenção: esta loja tem fidelidade até ${formatLocalDate(mensalidade.commitmentUntil ?? '')}. ` : ''}A cobrança e os meses em aberto são cancelados no Asaas, e a loja deixa de ser cobrada. O histórico fica. Não dá para reativar: para voltar a cobrar, gere uma nova.`}
        action={comAviso}
        initialState={estadoInicial({})}
        confirmLabel="Cancelar cobrança"
        cancelLabel="Manter cobrança"
        hidden={{ version: String(mensalidade.version) }}
      />
      {meses}
      <Card as="section" aria-labelledby="linha-titulo">
        <h2 id="linha-titulo" className="af-section__title">
          Linha do tempo
        </h2>
        {dados.timeline.length === 0 ? (
          <EmptyHint>Nada registrado ainda.</EmptyHint>
        ) : (
          <>
            <ul className="af-acctform">
              {dados.timeline.slice(0, LINHAS_VISIVEIS).map((t, i) => (
                <Linha key={`${t.at.getTime()}-${i}`} at={t.at} label={t.label} />
              ))}
            </ul>
            {dados.timeline.length > LINHAS_VISIVEIS ? (
              <details>
                <summary>Ver as {dados.timeline.length - LINHAS_VISIVEIS} mais antigas</summary>
                <ul className="af-acctform">
                  {dados.timeline.slice(LINHAS_VISIVEIS).map((t, i) => (
                    <Linha key={`${t.at.getTime()}-${i}`} at={t.at} label={t.label} />
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </Card>
    </>
  )
}
