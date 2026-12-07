'use client'
import { useState } from 'react'
import type { BillingPaymentStatus } from '@/server/db/generated/client'
import type { BusinessBillingPayment } from '@/server/domain/platform/billing/queries'
import { formatDate } from '@/server/time'
import { Button, Card, ConfirmDialog, DataList, Dialog, EmptyHint, Field, Input, MoneyField, StatusBadge } from '@/ui/components'
import type { BadgeTone, DataColumn } from '@/ui/components'
import { formatLocalDate, formatMoney } from '@/ui/format'
import { formatMoneyInput } from '@/ui/money'
import { estadoInicial } from '../forms'
import type { AcaoConta } from '../forms'
import { FolhaForm, useAvisando } from './Folha'
import { etapasDoMes, GerarMensagem } from './GerarMensagem'
import type { ContextoMensagem } from './GerarMensagem'

/** As ações por mês, já com o id da conta ligado no servidor pela página. */
export type AcoesMes = { alterar: AcaoConta; receber: AcaoConta; desfazer: AcaoConta; estornar: AcaoConta; cancelar: AcaoConta; restaurar: AcaoConta; marcar: AcaoConta }

const FUSO = 'America/Sao_Paulo'

const STATUS: Record<BillingPaymentStatus, { tone: BadgeTone; label: string }> = {
  PENDING: { tone: 'pending', label: 'A pagar' },
  OVERDUE: { tone: 'no-show', label: 'Vencida' },
  IN_ANALYSIS: { tone: 'pending', label: 'Em análise' },
  REFUSED: { tone: 'no-show', label: 'Recusada' },
  CONFIRMED: { tone: 'confirmed', label: 'Confirmada' },
  RECEIVED: { tone: 'done', label: 'Paga' },
  RECEIVED_IN_CASH: { tone: 'done', label: 'Paga em dinheiro' },
  PARTIALLY_REFUNDED: { tone: 'neutral', label: 'Estornada em parte' },
  CHARGEBACK: { tone: 'no-show', label: 'Chargeback' },
  REFUNDED: { tone: 'neutral', label: 'Estornada' },
  CANCELED: { tone: 'canceled', label: 'Cancelada' },
}

type Escolha = 'menu' | 'edit' | 'cash' | 'undoCash' | 'refund' | 'cancel' | 'restore' | 'message'

const ROTULO_ACAO = {
  edit: 'Alterar vencimento ou valor',
  cash: 'Receber em dinheiro',
  undoCash: 'Desfazer recebimento em dinheiro',
  refund: 'Estornar',
  cancel: 'Cancelar mês',
  restore: 'Restaurar mês',
} as const

function Alterar({ mes, acao, aberto, onClose }: { mes: BusinessBillingPayment; acao: AcaoConta; aberto: boolean; onClose: () => void }) {
  return (
    <FolhaForm
      open={aberto}
      onClose={onClose}
      title={`Alterar o mês de ${mes.month}`}
      action={acao}
      hidden={{ paymentId: mes.paymentId, version: String(mes.version) }}
      rotulo="Salvar"
    >
      {(state) => <CamposAlterar mes={mes} fields={state.fields} />}
    </FolhaForm>
  )
}

function CamposAlterar({ mes, fields }: { mes: BusinessBillingPayment; fields: Record<string, string> }) {
  const [vencimento, setVencimento] = useState(mes.dueDate)
  return (
    <>
      <Field label="Vencimento" hint="Se cair em fim de semana ou feriado, o Asaas passa para o próximo dia útil." error={fields.dueDate}>
        <Input type="date" name="dueDate" value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
      </Field>
      <Field label="Valor (R$)" error={fields.value}>
        <MoneyField name="value" defaultValue={formatMoneyInput(mes.valueCents)} />
      </Field>
    </>
  )
}

function Receber({ mes, acao, ctx, aberto, onClose }: { mes: BusinessBillingPayment; acao: AcaoConta; ctx: ContextoMensagem; aberto: boolean; onClose: () => void }) {
  return (
    <FolhaForm
      open={aberto}
      onClose={onClose}
      title={`Receber em dinheiro: ${mes.month}`}
      action={acao}
      hidden={{ paymentId: mes.paymentId, version: String(mes.version) }}
      rotulo="Registrar recebimento"
    >
      {(state) => <CamposReceber mes={mes} hoje={ctx.today} fields={state.fields} />}
    </FolhaForm>
  )
}

function CamposReceber({ mes, hoje: dia, fields }: { mes: BusinessBillingPayment; hoje: string; fields: Record<string, string> }) {
  const [data, setData] = useState(dia)
  return (
    <>
      <Field label="Data do recebimento" error={fields.paymentDate}>
        <Input type="date" name="paymentDate" value={data} max={dia} onChange={(e) => setData(e.target.value)} />
      </Field>
      <Field label="Valor recebido (R$)" error={fields.value}>
        <MoneyField name="value" defaultValue={formatMoneyInput(mes.valueCents)} />
      </Field>
    </>
  )
}

const CONFIRMACOES = {
  undoCash: { acao: 'desfazer', titulo: 'Desfazer recebimento em dinheiro', texto: 'O mês volta a ficar em aberto no Asaas.', rotulo: 'Desfazer recebimento' },
  refund: { acao: 'estornar', titulo: 'Estornar o pagamento', texto: 'O valor volta para quem pagou. O Asaas faz o estorno aos poucos: o mês continua como pago até ele confirmar. Não dá para desfazer.', rotulo: 'Estornar' },
  cancel: { acao: 'cancelar', titulo: 'Cancelar o mês', texto: 'O mês deixa de ser cobrado. O histórico fica e dá para restaurar depois.', rotulo: 'Cancelar mês' },
  restore: { acao: 'restaurar', titulo: 'Restaurar o mês', texto: 'O mês volta a ser cobrado no Asaas.', rotulo: 'Restaurar mês' },
} as const

function Confirmar({ tipo, mes, acoes, aberto, onClose }: { tipo: keyof typeof CONFIRMACOES; mes: BusinessBillingPayment; acoes: AcoesMes; aberto: boolean; onClose: () => void }) {
  const c = CONFIRMACOES[tipo]
  const comAviso = useAvisando(acoes[c.acao], onClose)
  return (
    <ConfirmDialog
      open={aberto}
      onClose={onClose}
      title={`${c.titulo}: ${mes.month}`}
      description={c.texto}
      action={comAviso}
      initialState={estadoInicial({})}
      confirmLabel={c.rotulo}
      cancelLabel="Voltar"
      hidden={{ paymentId: mes.paymentId, version: String(mes.version) }}
    />
  )
}

/** Os meses da mensalidade; cada um abre o menu de ações que o domínio aceita agora (`actions`), mais "Gerar mensagem". */
export function MesesTable({ payments, acoes, ctx }: { payments: BusinessBillingPayment[]; acoes: AcoesMes; ctx: ContextoMensagem }) {
  const [id, setId] = useState<string | null>(null)
  const [escolha, setEscolha] = useState<Escolha>('menu')
  const mes = payments.find((p) => p.paymentId === id) ?? null
  const abrir = (p: BusinessBillingPayment) => {
    setId(p.paymentId)
    setEscolha('menu')
  }
  const fechar = () => setId(null)
  const colunas: DataColumn<BusinessBillingPayment>[] = [
    { key: 'mes', header: 'Mês', primary: true, nowrap: true, cell: (p) => p.month },
    { key: 'venc', header: 'Vencimento', nowrap: true, cell: (p) => formatLocalDate(p.dueDate) },
    { key: 'valor', header: 'Valor', nowrap: true, align: 'end', cell: (p) => formatMoney(p.valueCents) },
    { key: 'liquido', header: 'Líquido', nowrap: true, align: 'end', cell: (p) => (p.netValueCents === null ? 'Sem dado' : formatMoney(p.netValueCents)) },
    {
      key: 'status',
      header: 'Situação',
      nowrap: true,
      cell: (p) => (
        <>
          <StatusBadge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</StatusBadge>
          {p.upcoming ? <StatusBadge tone="neutral">Mês futuro</StatusBadge> : null}
        </>
      ),
    },
    { key: 'pago', header: 'Pago em', nowrap: true, cell: (p) => (p.paidAt === null ? 'Em aberto' : formatDate(p.paidAt, FUSO)) },
    {
      key: 'acoes',
      header: 'Ações',
      actions: true,
      cell: (p) =>
        p.actions.length === 0 && etapasDoMes(p.status).length === 0 ? null : (
          <Button size="sm" variant="secondary" onClick={() => abrir(p)} aria-label={`Ações do mês de ${p.month}`}>
            Ações
          </Button>
        ),
    },
  ]
  return (
    <Card as="section" className="af-listpanel" aria-labelledby="meses-titulo">
      <h2 id="meses-titulo" className="af-keycard__name">
        Meses
      </h2>
      <DataList label="Meses da mensalidade" columns={colunas} rows={payments} rowKey={(p) => p.paymentId} empty={<EmptyHint>O Asaas ainda não gerou nenhum mês.</EmptyHint>} />
      {mes === null ? null : (
        <>
          <Dialog open={escolha === 'menu'} onClose={fechar} title={`Mês de ${mes.month}`}>
            <div className="af-acctform">
              {mes.actions.map((a) => (
                <Button key={a} variant={a === 'refund' || a === 'cancel' ? 'danger' : 'secondary'} onClick={() => setEscolha(a)}>
                  {ROTULO_ACAO[a]}
                </Button>
              ))}
              {etapasDoMes(mes.status).length > 0 ? (
                <Button variant="secondary" onClick={() => setEscolha('message')}>
                  Gerar mensagem
                </Button>
              ) : null}
              <Button variant="ghost" onClick={fechar}>
                Fechar
              </Button>
            </div>
          </Dialog>
          <Alterar mes={mes} acao={acoes.alterar} aberto={escolha === 'edit'} onClose={fechar} />
          <Receber mes={mes} acao={acoes.receber} ctx={ctx} aberto={escolha === 'cash'} onClose={fechar} />
          {(['undoCash', 'refund', 'cancel', 'restore'] as const).map((t) => (
            <Confirmar key={t} tipo={t} mes={mes} acoes={acoes} aberto={escolha === t} onClose={fechar} />
          ))}
          <GerarMensagem open={escolha === 'message'} onClose={fechar} mes={mes} ctx={ctx} marcar={acoes.marcar} />
        </>
      )}
    </Card>
  )
}
