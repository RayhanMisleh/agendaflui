'use client'
import { addDays } from '@/server/time'
import { trialEndFor, trialProblem, TRIAL_MAX_DAYS, TRIAL_PERIODS } from '@/server/domain/platform/billing/trial-dates'
import type { TrialPeriod } from '@/server/domain/platform/billing/trial-dates'
import { ChoiceCard, Field, Input } from '@/ui/components'
import { formatLocalDate } from '@/ui/format'

const TITULO: Record<TrialPeriod, string> = { days7: '7 dias', days15: '15 dias', month: '1 mês', date: 'Outro período' }

const ehPeriodo = (v: string): v is TrialPeriod => (TRIAL_PERIODS as readonly string[]).includes(v)

/** O dia em que a cobrança começa com esta escolha; `null` sem teste ou com a data ainda por escolher. */
export function inicioDaCobranca(periodo: string, data: string, inicio: string, hoje: string): string | null {
  if (!ehPeriodo(periodo)) return null
  const fim = trialEndFor(periodo, data, inicio)
  return trialProblem(fim, hoje) === null ? fim : null
}

/** "Outro período" sem data, ou com uma que não vale. Só serve para avisar antes do envio: quem decide é o domínio. */
export const faltaData = (periodo: string, data: string, hoje: string): boolean => periodo === 'date' && inicioDaCobranca(periodo, data, hoje, hoje) === null

export const MSG_DATA = 'Escolha um dia de hoje até 1 ano à frente.'

/** "Grátis até 09/01/2027. A cobrança começa em 10/01/2027." */
export const fraseDoTeste = (cobrancaEm: string): string => `Grátis até ${formatLocalDate(addDays(cobrancaEm, -1))}. A cobrança começa em ${formatLocalDate(cobrancaEm)}.`

/**
 * Quanto tempo de teste grátis: cartões com a data já contada e, em "Outro período", o último dia grátis. `inicio` é de onde os
 * tamanhos prontos contam (hoje, ou o fim do teste que está valendo, para estender). Sem JavaScript o campo da data fica sempre à vista.
 */
export function PeriodoDoTeste(p: {
  periodo: string
  onPeriodo: (v: string) => void
  data: string
  onData: (v: string) => void
  nomes: { periodo: string; data: string }
  erros: { periodo?: string | undefined; data?: string | undefined }
  hoje: string
  inicio: string
  comSemTeste?: boolean
  dataSempre?: boolean
}) {
  const estende = p.inicio !== p.hoje
  const fim = inicioDaCobranca(p.periodo, p.data, p.inicio, p.hoje)
  // O ano entra dígito a dígito (0002, 0020...): só depois de completo a data recebe o aviso.
  const foraDoPrazo = p.data >= '1000' && faltaData(p.periodo, p.data, p.hoje)
  const mostraData = p.dataSempre === true || p.periodo === 'date'
  return (
    <div className="af-teste">
      <div className={`af-teste__opcoes${p.comSemTeste ? ' af-teste__opcoes--5' : ''}`} role="radiogroup" aria-label="Teste grátis">
        {p.comSemTeste ? (
          <ChoiceCard type="radio" name={p.nomes.periodo} value="none" checked={p.periodo === 'none'} onChange={p.onPeriodo} title="Sem teste" detail="Cobrança desde já" />
        ) : null}
        {TRIAL_PERIODS.map((op) => {
          const ate = op === 'date' ? null : trialEndFor(op, '', p.inicio)
          return (
            <ChoiceCard
              key={op}
              type="radio"
              name={p.nomes.periodo}
              value={op}
              checked={p.periodo === op}
              onChange={p.onPeriodo}
              title={op === 'date' ? (estende ? 'Outra data' : TITULO.date) : `${estende ? 'Mais ' : ''}${TITULO[op]}`}
              detail={ate === null ? 'Você escolhe o dia' : `Até ${formatLocalDate(addDays(ate, -1))}`}
            />
          )
        })}
      </div>
      {p.erros.periodo ? (
        <p role="alert" className="af-field__error">
          {p.erros.periodo}
        </p>
      ) : null}
      {mostraData ? (
        <div className="af-teste__data">
          <Field label="Último dia grátis" hint={p.dataSempre ? `Só vale com "${estende ? 'Outra data' : TITULO.date}".` : 'De hoje até 1 ano à frente.'} error={foraDoPrazo ? MSG_DATA : p.erros.data}>
            <Input type="date" name={p.nomes.data} value={p.data} min={p.hoje} max={addDays(p.hoje, TRIAL_MAX_DAYS - 1)} onChange={(e) => p.onData(e.target.value)} />
          </Field>
        </div>
      ) : null}
      {fim === null ? null : (
        <p role="status" className="af-teste__frase">
          {fraseDoTeste(fim)}
        </p>
      )}
    </div>
  )
}
