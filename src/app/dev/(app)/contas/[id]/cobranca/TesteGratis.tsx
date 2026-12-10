'use client'
import { useState } from 'react'
import type { TrialView } from '@/server/domain/platform/billing/trial-dates'
import { Button, Card, ConfirmDialog, StatusDot } from '@/ui/components'
import type { StateTone } from '@/ui/components'
import { formatLocalDate } from '@/ui/format'
import { PeriodoDoTeste } from '../../../_lib/PeriodoDoTeste'
import { estadoInicial } from '../forms'
import type { AcaoConta } from '../forms'
import { FolhaForm, useAvisando } from './Folha'

export type DadosTeste = {
  businessVersion: number
  trial: TrialView | null
  /** Com cobrança gerada o teste só aparece: ele não muda mais. */
  comCobranca: boolean
  /** O primeiro vencimento em aberto da cobrança gerada. */
  primeiroVencimento: string | null
  hoje: string
}

function Campos({ inicio, hoje, fields }: { inicio: string; hoje: string; fields: Record<string, string> }) {
  const [periodo, setPeriodo] = useState('month')
  const [data, setData] = useState('')
  return <PeriodoDoTeste periodo={periodo} onPeriodo={setPeriodo} data={data} onData={setData} nomes={{ periodo: 'trial', data: 'trialDate' }} erros={{ periodo: fields.trial, data: fields.trialDate }} hoje={hoje} inicio={inicio} />
}

function situacao(t: TrialView | null): { tone: StateTone; label: string } {
  if (t === null) return { tone: 'neutral', label: 'Sem teste' }
  if (t.state === 'ended') return { tone: 'warning', label: 'Teste acabou' }
  return { tone: 'success', label: t.daysLeft === 1 ? 'Em teste, hoje é o último dia' : `Em teste, faltam ${t.daysLeft} dias` }
}

function texto({ trial, comCobranca, primeiroVencimento }: DadosTeste): string {
  if (trial === null) return 'Dê um tempo grátis antes da primeira cobrança. A loja usa tudo normalmente durante o teste.'
  if (trial.state === 'ended') return 'O teste acabou e falta gerar a cobrança. A loja continua funcionando. Gere o link abaixo ou dê mais tempo.'
  if (!comCobranca) return 'Dá para gerar o link de cobrança já: o primeiro vencimento fica para depois do teste.'
  return `O link de cobrança já foi gerado${primeiroVencimento === null ? '' : `, com vencimento em ${formatLocalDate(primeiroVencimento)}`}. Para mudar o teste, cancele a cobrança e gere outra.`
}

/** O teste grátis da conta: situação, datas e as ações de dar, estender, mudar, encerrar e retirar. */
export function TesteGratis({ dados, acao }: { dados: DadosTeste; acao: AcaoConta }) {
  const { trial, hoje } = dados
  const [mudar, setMudar] = useState(false)
  const [fechar, setFechar] = useState(false)
  const avisando = useAvisando(acao, () => setFechar(false))
  const s = situacao(trial)
  const ativo = trial?.state === 'active'
  const rotulo = trial === null ? 'Dar teste grátis' : ativo ? 'Estender ou mudar' : 'Dar mais tempo'
  const version = String(dados.businessVersion)
  return (
    <Card as="section" aria-labelledby="teste-titulo">
      <div className="af-card__head">
        <h2 id="teste-titulo" className="af-section__title">
          Teste grátis
        </h2>
        <StatusDot tone={s.tone} label={s.label} />
      </div>
      {trial === null ? null : (
        <dl className="af-facts">
          <div>
            <dt>{ativo ? 'Grátis até' : 'Foi grátis até'}</dt>
            <dd>{formatLocalDate(trial.lastFreeDay)}</dd>
          </div>
          <div>
            <dt>{ativo ? 'A cobrança começa em' : 'A cobrança começaria em'}</dt>
            <dd>{formatLocalDate(trial.endsOn)}</dd>
          </div>
        </dl>
      )}
      <p className="af-integration__help">{texto(dados)}</p>
      {dados.comCobranca ? null : (
        <div className="af-actions">
          <Button variant="secondary" onClick={() => setMudar(true)}>
            {rotulo}
          </Button>
          {trial === null ? null : (
            <Button variant="secondary" className={ativo ? 'af-button--perigo' : ''} onClick={() => setFechar(true)}>
              {ativo ? 'Encerrar teste' : 'Retirar teste'}
            </Button>
          )}
        </div>
      )}
      <FolhaForm open={mudar} onClose={() => setMudar(false)} title={ativo ? 'Estender ou mudar o teste' : trial === null ? rotulo : 'Dar mais tempo de teste'} action={acao} hidden={{ version }} rotulo="Salvar teste">
        {(state) => <Campos inicio={ativo ? trial.endsOn : hoje} hoje={hoje} fields={state.fields} />}
      </FolhaForm>
      <ConfirmDialog
        open={fechar}
        onClose={() => setFechar(false)}
        title={ativo ? 'Encerrar o teste grátis' : 'Retirar o teste grátis'}
        description={
          ativo
            ? 'O teste acaba agora e a cobrança já pode começar hoje. A loja continua funcionando, e ninguém é cobrado até você gerar o link.'
            : 'A conta deixa de aparecer como teste que acabou e fica sem cobrança. A loja continua funcionando.'
        }
        action={avisando}
        initialState={estadoInicial({})}
        confirmLabel={ativo ? 'Encerrar teste' : 'Retirar teste'}
        cancelLabel="Voltar"
        hidden={{ version, trial: ativo ? 'end' : 'none' }}
      />
    </Card>
  )
}
