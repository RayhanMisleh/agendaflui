'use client'
import { useActionState, useState } from 'react'
import { MessageSquareText, Pause, Play } from 'lucide-react'
import type { BillingSubscriptionStatus } from '@/server/db/generated/client'
import type { BusinessBilling } from '@/server/domain/platform/billing/queries'
import { formatDateTime } from '@/server/time'
import { Button, Card, ConfirmDialog, CopyButton, EmptyHint, Field, FormErrors, LinkButton, MoneyField, StatusBadge, StatusDot, Checkbox } from '@/ui/components'
import type { StateTone } from '@/ui/components'
import { formatLocalDate, formatMoney } from '@/ui/format'
import { formatMoneyInput } from '@/ui/money'
import { estadoInicial } from '../forms'
import type { AcaoConta } from '../forms'
import { FolhaForm, ROTULOS_COBRANCA, useAvisando } from './Folha'
import { ETAPA_ROTULO, etapasDoMes, GerarMensagem } from './GerarMensagem'
import type { ContextoMensagem } from './GerarMensagem'

const FUSO = 'America/Sao_Paulo'

/** As ações da mensalidade, já com o id da conta ligado no servidor pela página. */
export type AcoesMensalidade = { alterarValor: AcaoConta; cancelar: AcaoConta; pausar: AcaoConta; marcar: AcaoConta }

type Mensalidade = NonNullable<BusinessBilling['subscription']>

const SITUACAO_ASSINATURA: Record<BillingSubscriptionStatus, { tone: StateTone; label: string }> = {
  CREATING: { tone: 'warning', label: 'Ativação em andamento' },
  ACTIVE: { tone: 'success', label: 'Ativa' },
  CANCELED: { tone: 'neutral', label: 'Cancelada' },
  CANCEL_FAILED: { tone: 'danger', label: 'Cancelamento pendente' },
}

const FORMA: Record<Mensalidade['method'], string> = { PIX: 'Pix', BOLETO: 'Boleto', PIX_BOLETO: 'Boleto com Pix' }

const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`

/** "Em dia", "vence em X dias" ou "vencida há X dias". */
export function textoDaSituacao(s: BusinessBilling['situation']): string {
  if (s.kind === 'overdue') return `Vencida há ${plural(s.days ?? 0, 'dia', 'dias')}`
  if (s.kind === 'due_soon') {
    if (s.days === 0) return 'Vence hoje'
    return `Vence em ${plural(s.days ?? 0, 'dia', 'dias')}`
  }
  return s.kind === 'ok' ? 'Em dia' : 'Sem cobrança'
}

export const TOM_DA_SITUACAO: Record<BusinessBilling['situation']['kind'], StateTone> = { ok: 'success', due_soon: 'warning', overdue: 'danger', none: 'neutral' }

/** O mês que "Gerar mensagem" usa no cartão: o em aberto mais antigo; sem ele, o pago mais recente. */
function mesPadrao(pagamentos: BusinessBilling['payments']): BusinessBilling['payments'][number] | null {
  const abertos = pagamentos.filter((p) => etapasDoMes(p.status).includes('BEFORE')).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  if (abertos[0]) return abertos[0]
  return pagamentos.find((p) => etapasDoMes(p.status).includes('PAID')) ?? null
}

function Pausar({ mensalidade, acao }: { mensalidade: Mensalidade; acao: AcaoConta }) {
  const comAviso = useAvisando(acao)
  const [state, formAction, pending] = useActionState(comAviso, estadoInicial({}))
  return (
    <form action={formAction}>
      <FormErrors message={state.message} fields={state.fields} labels={ROTULOS_COBRANCA} />
      <input type="hidden" name="version" value={mensalidade.version} />
      <input type="hidden" name="paused" value={mensalidade.remindersPaused ? 'false' : 'true'} />
      <Button type="submit" variant="secondary" loading={pending} icon={mensalidade.remindersPaused ? <Play size={16} /> : <Pause size={16} />}>
        {mensalidade.remindersPaused ? 'Retomar avisos' : 'Pausar avisos'}
      </Button>
    </form>
  )
}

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

/** O cartão da mensalidade, os próximos avisos e a linha do tempo. */
export function MensalidadeAtiva({ dados, ctx, acoes }: { dados: BusinessBilling; ctx: ContextoMensagem; acoes: AcoesMensalidade }) {
  const mensalidade = dados.subscription
  const [valor, setValor] = useState(false)
  const [cancelar, setCancelar] = useState(false)
  const [mensagem, setMensagem] = useState(false)
  const comAviso = useAvisando(acoes.cancelar, () => setCancelar(false))
  if (mensalidade === null) return null
  const situacao = SITUACAO_ASSINATURA[mensalidade.status]
  const ativa = mensalidade.status === 'ACTIVE'
  const padrao = mesPadrao(dados.payments)
  return (
    <>
      <Card as="section" className="af-keycard" aria-labelledby="mensalidade-titulo">
        <div className="af-keycard__head">
          <h2 id="mensalidade-titulo" className="af-keycard__name">
            Mensalidade
          </h2>
          <StatusDot tone={situacao.tone} label={situacao.label} />
        </div>
        {dados.alertCancelFailed ? (
          <p role="alert" className="af-formerrors">
            O Asaas não confirmou o cancelamento desta mensalidade. A rotina diária tenta de novo. Até lá, não dá para ativar outra.
          </p>
        ) : null}
        {mensalidade.status === 'CREATING' ? <p className="af-integration__help">A ativação está em andamento. Recarregue a página em instantes.</p> : null}
        {!dados.settingsConnected ? <p className="af-integration__help">O Asaas não está conectado. Conecte em Sistema, Asaas para alterar a mensalidade.</p> : null}
        <dl className="af-acctform">
          <div>
            <dt className="af-integration__help">Valor</dt>
            <dd>{formatMoney(mensalidade.valueCents)}</dd>
          </div>
          <div>
            <dt className="af-integration__help">Vencimento</dt>
            <dd>Todo dia {mensalidade.dueDay}</dd>
          </div>
          <div>
            <dt className="af-integration__help">Forma de pagamento</dt>
            <dd>{FORMA[mensalidade.method]}</dd>
          </div>
          <div>
            <dt className="af-integration__help">Situação</dt>
            <dd>
              <StatusDot tone={TOM_DA_SITUACAO[dados.situation.kind]} label={textoDaSituacao(dados.situation)} />
              {mensalidade.remindersPaused ? <StatusBadge tone="neutral">Avisos pausados</StatusBadge> : null}
            </dd>
          </div>
        </dl>
        {dados.publicUrl === null ? null : (
          <div className="af-integration__url">
            <code>{dados.publicUrl}</code>
            <CopyButton text={dados.publicUrl} label="Copiar link" variant="secondary" />
            <LinkButton href={dados.publicUrl} variant="secondary" size="sm" external>
              Abrir página
            </LinkButton>
          </div>
        )}
        <div className="af-acctform__foot">
          {padrao === null ? null : (
            <Button variant="secondary" icon={<MessageSquareText size={16} />} onClick={() => setMensagem(true)}>
              Gerar mensagem
            </Button>
          )}
          {ativa ? (
            <>
              <Pausar mensalidade={mensalidade} acao={acoes.pausar} />
              <Button variant="secondary" onClick={() => setValor(true)}>
                Alterar valor
              </Button>
              <Button variant="danger" onClick={() => setCancelar(true)}>
                Cancelar mensalidade
              </Button>
            </>
          ) : null}
        </div>
      </Card>
      {padrao === null ? null : <GerarMensagem open={mensagem} onClose={() => setMensagem(false)} mes={padrao} ctx={ctx} marcar={acoes.marcar} />}
      <FolhaForm
        open={valor}
        onClose={() => setValor(false)}
        title="Alterar o valor da mensalidade"
        action={acoes.alterarValor}
        hidden={{ version: String(mensalidade.version) }}
        rotulo="Salvar valor"
      >
        {(state) => <CamposValor mensalidade={mensalidade} fields={state.fields} />}
      </FolhaForm>
      <ConfirmDialog
        open={cancelar}
        onClose={() => setCancelar(false)}
        title="Cancelar a mensalidade"
        description="A mensalidade e os meses em aberto são cancelados no Asaas, e a loja deixa de ser cobrada. O histórico fica. Não dá para reativar: para voltar a cobrar, ative uma nova."
        action={comAviso}
        initialState={estadoInicial({})}
        confirmLabel="Cancelar mensalidade"
        cancelLabel="Manter mensalidade"
        hidden={{ version: String(mensalidade.version) }}
      />
      <Card as="section" className="af-keycard" aria-labelledby="proximos-titulo">
        <h2 id="proximos-titulo" className="af-keycard__name">
          Próximos avisos
        </h2>
        {dados.upcomingReminders.length === 0 ? (
          <EmptyHint>{mensalidade.remindersPaused ? 'Os avisos estão pausados.' : 'Nenhum aviso por vir para o mês a pagar.'}</EmptyHint>
        ) : (
          <ul className="af-acctform">
            {dados.upcomingReminders.map((r) => (
              <li key={r.step}>
                {formatLocalDate(r.date)}: {ETAPA_ROTULO[r.step]}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card as="section" className="af-keycard" aria-labelledby="linha-titulo">
        <h2 id="linha-titulo" className="af-keycard__name">
          Linha do tempo
        </h2>
        {dados.timeline.length === 0 ? (
          <EmptyHint>Nada registrado ainda.</EmptyHint>
        ) : (
          <ul className="af-acctform">
            {dados.timeline.map((t, i) => (
              <Linha key={`${t.at.getTime()}-${i}`} at={t.at} label={t.label} />
            ))}
          </ul>
        )}
      </Card>
    </>
  )
}
