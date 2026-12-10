'use client'
import { useActionState, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { BillingSettingsView } from '@/server/domain/platform/billing/settings'
import { Button, Card, ConfirmDialog, CopyButton, Field, FormErrors, Input, Select, StatusDot, Switch } from '@/ui/components'
import type { StateTone } from '@/ui/components'
import { estadoInicial } from '../../contas/[id]/forms'
import type { AcaoConta } from '../../contas/[id]/forms'

/** As ações da tela, já prontas no servidor. */
export type AcoesAsaas = {
  testar: AcaoConta
  conectar: AcaoConta
  trocar: AcaoConta
  reativar: AcaoConta
  desconectar: AcaoConta
  limpar: AcaoConta
  padroes: AcaoConta
}

/** O que a tela sabe: situação, 4 últimos caracteres e os padrões. Chave nenhuma chega aqui. */
export type AsaasDados = BillingSettingsView

const ROTULOS: Record<string, string> = {
  apiKey: 'Chave de API',
  environment: 'Ambiente',
  confirmName: 'Confirmação',
  fine: 'Multa',
  interest: 'Juros',
  payableDays: 'Janela de "a pagar"',
}

const AMBIENTE_TEXTO = { SANDBOX: 'Testes (sandbox)', PRODUCTION: 'Produção' } as const
const WEBHOOK: Record<'ACTIVE' | 'INTERRUPTED' | 'ERROR' | 'DISCONNECTED', { tone: StateTone; label: string }> = {
  ACTIVE: { tone: 'success', label: 'Ativo' },
  INTERRUPTED: { tone: 'warning', label: 'Interrompido' },
  ERROR: { tone: 'danger', label: 'Erro' },
  DISCONNECTED: { tone: 'neutral', label: 'Desconectado' },
}

function textoPix(ok: boolean | null): string {
  if (ok === null) return 'Não foi possível verificar a chave PIX'
  return ok ? 'Chave PIX ativa' : 'Sem chave PIX ativa'
}

function Mensagem({ ok, message }: { ok: boolean; message: string | null }) {
  return ok && message ? (
    <p role="status" className="af-acctform__ok">
      {message}
    </p>
  ) : null
}

/** Formulário pequeno de uma ação só (versão escondida, botão e a resposta). */
function Simples({ action, version, children, rotulo, variante = 'secondary' }: { action: AcaoConta; version: number; children?: ReactNode; rotulo: string; variante?: 'primary' | 'secondary' }) {
  const [state, formAction, pending] = useActionState(action, estadoInicial({ version: String(version) }))
  return (
    <form action={formAction} className="af-acctform" noValidate>
      <input type="hidden" name="version" value={version} />
      {state.ok ? null : <FormErrors message={state.message} fields={state.fields} labels={ROTULOS} />}
      {children}
      <div className="af-acctform__foot">
        <Button type="submit" variant={variante} loading={pending}>
          {rotulo}
        </Button>
        <Mensagem ok={state.ok} message={state.message} />
      </div>
    </form>
  )
}

function Desconectada({ dados, acoes }: { dados: AsaasDados; acoes: AcoesAsaas }) {
  const [teste, testar, testando] = useActionState(acoes.testar, estadoInicial({ version: String(dados.version) }))
  const [conexao, conectar, conectando] = useActionState(acoes.conectar, estadoInicial({ version: String(dados.version) }))
  const [ultimo, setUltimo] = useState<'teste' | 'conexao'>('conexao')
  const [ambiente, setAmbiente] = useState<string>(dados.environment)
  const [chave, setChave] = useState('')
  const [obsoleto, setObsoleto] = useState(false)
  const atual = ultimo === 'teste' ? teste : conexao
  const pix = teste.values.testPix
  return (
    <Card as="section" className="af-keycard" aria-labelledby="asaas-titulo">
      <div className="af-keycard__head">
        <h2 id="asaas-titulo" className="af-keycard__name">
          Conexão com o Asaas
        </h2>
        <StatusDot tone="neutral" label="Desconectado" />
      </div>
      <p className="af-integration__help">
        Cole a chave de API da conta do Asaas da plataforma. Testar a conexão não grava nada; Ativar guarda a chave e registra o webhook.
      </p>
      <form action={conectar} className="af-acctform" noValidate>
        <input type="hidden" name="version" value={dados.version} />
        {atual.ok ? null : <FormErrors message={atual.message} fields={atual.fields} labels={ROTULOS} />}
        <Field label="Ambiente" hint="Os dados de teste e os de produção não se misturam." error={atual.fields.environment}>
          <Select name="environment" value={ambiente} onChange={(e) => {
              setAmbiente(e.target.value)
              setObsoleto(true)
            }}>
            <option value="SANDBOX">{AMBIENTE_TEXTO.SANDBOX}</option>
            <option value="PRODUCTION">{AMBIENTE_TEXTO.PRODUCTION}</option>
          </Select>
        </Field>
        <Field label="Chave de API" error={atual.fields.apiKey}>
          <Input type="password" name="apiKey" value={chave} onChange={(e) => {
              setChave(e.target.value)
              setObsoleto(true)
            }} autoComplete="new-password" autoCapitalize="none" spellCheck={false} />
        </Field>
        {ultimo === 'teste' && teste.ok && !obsoleto ? (
          <p role="status" className="af-acctform__ok">
            Conta: {teste.values.testAccount}. {textoPix(pix === 'ok' ? true : pix === 'no' ? false : null)}.
          </p>
        ) : null}
        <div className="af-acctform__foot">
          <Button type="submit" variant="secondary" formAction={testar} loading={testando} onClick={() => {
              setUltimo('teste')
              setObsoleto(false)
            }}>
            Testar conexão
          </Button>
          <Button type="submit" variant="primary" loading={conectando} onClick={() => setUltimo('conexao')}>
            Ativar
          </Button>
        </div>
      </form>
    </Card>
  )
}

function Conectada({ dados, acoes }: { dados: AsaasDados; acoes: AcoesAsaas }) {
  const [trocando, setTrocando] = useState(false)
  const [desligando, setDesligando] = useState(false)
  const [limpando, setLimpando] = useState(false)
  const [novaChave, setNovaChave] = useState('')
  const { trocar, limpar } = acoes
  // Dá certo: a folha de confirmação fecha (a página revalida) e a chave digitada sai da tela.
  const limparEFechar = useMemo<AcaoConta>(
    () => async (prev, fd) => {
      const r = await limpar(prev, fd)
      if (r.ok) setLimpando(false)
      return r
    },
    [limpar],
  )
  const trocarELimpar = useMemo<AcaoConta>(
    () => async (prev, fd) => {
      const r = await trocar(prev, fd)
      if (r.ok) setNovaChave('')
      return r
    },
    [trocar],
  )
  const versao = String(dados.version)
  const webhook = WEBHOOK[dados.webhookStatus]
  return (
    <Card as="section" className="af-keycard" aria-labelledby="asaas-titulo">
      <div className="af-keycard__head">
        <h2 id="asaas-titulo" className="af-keycard__name">
          Conexão com o Asaas
        </h2>
        <StatusDot tone="success" label="Conectado" detail={`Chave …${dados.apiKeyLast4 ?? '----'}`} />
      </div>
      <dl className="af-acctform">
        <div>
          <dt className="af-integration__help">Conta</dt>
          <dd>{dados.accountName ?? 'Sem nome'}</dd>
        </div>
        <div>
          <dt className="af-integration__help">Ambiente</dt>
          <dd>{AMBIENTE_TEXTO[dados.environment]}</dd>
        </div>
        <div>
          <dt className="af-integration__help">Chave PIX</dt>
          <dd>{textoPix(dados.pixKeyOk)}</dd>
        </div>
        <div>
          <dt className="af-integration__help">Webhook</dt>
          <dd>
            <StatusDot tone={webhook.tone} label={webhook.label} />
          </dd>
        </div>
      </dl>
      {dados.webhookStatus === 'ACTIVE' ? null : (
        <Simples action={acoes.reativar} version={dados.version} rotulo="Reativar">
          <p className="af-integration__help">O Asaas parou de entregar os avisos de pagamento. Reative o webhook para voltar a receber.</p>
        </Simples>
      )}
      <div>
        <h3 className="af-keys__title">Endereço do webhook</h3>
        <div className="af-integration__url">
          <code>{dados.webhookUrl}</code>
          <CopyButton text={dados.webhookUrl} label="Copiar o endereço do webhook" variant="secondary" />
        </div>
      </div>
      {dados.hasBillingData ? (
        <p className="af-integration__help">Já existem cobranças gravadas: só dá para trocar a chave por outra da mesma conta e do mesmo ambiente.</p>
      ) : null}
      {trocando ? (
        <Simples action={trocarELimpar} version={dados.version} rotulo="Salvar a nova chave" variante="primary">
          <Field label="Nova chave de API" hint="Precisa ser da mesma conta e do mesmo ambiente.">
            <Input type="password" name="apiKey" autoComplete="new-password" autoCapitalize="none" spellCheck={false} value={novaChave} onChange={(e) => setNovaChave(e.target.value)} />
          </Field>
        </Simples>
      ) : null}
      <div className="af-acctform__foot">
        <Button variant="secondary" size="sm" onClick={() => {
            setTrocando((v) => !v)
            setNovaChave('')
          }}>
          {trocando ? 'Cancelar a troca' : 'Trocar chave'}
        </Button>
        <Button variant="danger" size="sm" onClick={() => setDesligando(true)}>
          Desconectar
        </Button>
        {dados.environment === 'SANDBOX' ? (
          <Button variant="danger" size="sm" onClick={() => setLimpando(true)}>
            Limpar dados de teste
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={desligando}
        onClose={() => setDesligando(false)}
        title="Desconectar o Asaas"
        description="A chave e o webhook são removidos. Só dá para desconectar sem mensalidades ativas."
        action={acoes.desconectar}
        initialState={estadoInicial({ version: versao })}
        confirmLabel="Desconectar"
        hidden={{ version: versao }}
      />
      <ConfirmDialog
        open={limpando}
        onClose={() => setLimpando(false)}
        title="Limpar dados de teste"
        description="Apaga as cobranças, mensalidades e eventos guardados aqui. Não muda nada no Asaas. Não dá para desfazer."
        action={limparEFechar}
        initialState={estadoInicial({ version: versao })}
        confirmLabel="Limpar dados de teste"
        targetName="sandbox"
        hidden={{ version: versao }}
      />
    </Card>
  )
}

const bpTexto = (bp: number): string => String(bp / 100).replace('.', ',')

function Padroes({ dados, acao }: { dados: AsaasDados; acao: AcaoConta }) {
  const inicial = {
    version: String(dados.version),
    fine: bpTexto(dados.fineBp),
    interest: bpTexto(dados.interestMonthBp),
    payableDays: String(dados.payableWindowDays),
  }
  const [state, formAction, pending] = useActionState(acao, estadoInicial(inicial))
  const [avisa, setAvisa] = useState(dados.asaasNotifies)
  const v = (nome: keyof typeof inicial): string => state.values[nome] ?? inicial[nome]
  return (
    <Card as="section" className="af-keycard" aria-labelledby="padroes-titulo">
      <h2 id="padroes-titulo" className="af-keycard__name">
        Multa, juros e janela
      </h2>
      <p className="af-integration__help">Valem para as novas cobranças. Valor, ciclo e forma de pagamento vêm do plano de cada conta.</p>
      <form action={formAction} className="af-acctform" noValidate>
        <input type="hidden" name="version" value={dados.version} />
        {state.ok ? null : <FormErrors message={state.message} fields={state.fields} labels={ROTULOS} />}
        <Field label="Multa por atraso (%)" hint="No máximo 2%." error={state.fields.fine}>
          <Input name="fine" inputMode="decimal" autoComplete="off" defaultValue={v('fine')} />
        </Field>
        <Field label="Juros (% ao mês)" hint="No máximo 1% ao mês." error={state.fields.interest}>
          <Input name="interest" inputMode="decimal" autoComplete="off" defaultValue={v('interest')} />
        </Field>
        <Field label={'Janela de "a pagar" (dias)'} hint="Quantos dias antes do vencimento o mês aparece como a pagar." error={state.fields.payableDays}>
          <Input name="payableDays" type="number" min={0} max={31} defaultValue={v('payableDays')} />
        </Field>
        {avisa ? <input type="hidden" name="asaasNotifies" value="on" /> : null}
        <Switch checked={avisa} onCheckedChange={setAvisa} label="O Asaas também avisa o cliente (e-mail e SMS do Asaas)" />
        <div className="af-acctform__foot">
          <Button type="submit" variant="primary" loading={pending}>
            Salvar
          </Button>
          <Mensagem ok={state.ok} message={state.message} />
        </div>
      </form>
    </Card>
  )
}

/** Sistema > Asaas: a conexão e a multa, os juros e a janela de cobrança. A chave de API nunca volta à tela. */
export function AsaasForms({ dados, acoes }: { dados: AsaasDados; acoes: AcoesAsaas }) {
  return (
    <div className="af-keys__list">
      {dados.connected ? <Conectada dados={dados} acoes={acoes} /> : <Desconectada dados={dados} acoes={acoes} />}
      <Padroes dados={dados} acao={acoes.padroes} />
    </div>
  )
}
