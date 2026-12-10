'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { CircleAlert, CircleCheck, CreditCard, FileText, Gift, QrCode } from 'lucide-react'
import type { PublicPage, PublicPayment, PublicTrial } from '@/server/domain/platform/billing/public-page'
import { Button, Card, CopyButton } from '@/ui/components'
import { jaPaguei, recarregar, revelouPagamento, verMes, type Resposta } from './actions'

type Props = { token: string; inicial: PublicPage | null }

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const brl = (cents: number): string => BRL.format(cents / 100)
/** `2026-12-10` → `10/12/2026`, só com texto (sem `Date`, sem fuso). */
const data = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`

/** QR como imagem de dados: o SVG vem pronto do servidor, mas nunca entra como HTML na página. */
const qrSrc = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

function Vencimento({ p }: { p: PublicPayment }) {
  return (
    <p className="af-pagar__due">
      Vence em {data(p.dueDate)}
      {p.daysOverdue > 0 ? <strong className="af-pagar__late"> · vencida há {p.daysOverdue} {p.daysOverdue === 1 ? 'dia' : 'dias'}</strong> : null}
    </p>
  )
}

/** Ainda no teste grátis: até quando, e quando vence a primeira cobrança. */
function Teste({ t }: { t: PublicTrial }) {
  return (
    <div className="af-pagar__trial">
      <Gift size={20} aria-hidden="true" />
      <p>
        <strong>Teste grátis até {data(t.lastFreeDay)}.</strong> {t.firstDueDate === null ? null : `A primeira cobrança vence em ${data(t.firstDueDate)}.`}
      </p>
    </div>
  )
}

function Metodos({ token, p, onRetry, retrying }: { token: string; p: PublicPayment; onRetry: () => void; retrying: boolean }) {
  const [pix, setPix] = useState(false)
  const [boleto, setBoleto] = useState(false)
  const visto = useRef(false)
  const registrar = (): void => {
    if (visto.current) return
    visto.current = true
    void revelouPagamento(token, p.paymentId)
  }
  const tentar = (
    <div role="status" className="af-pagar__retry">
      <p>{p.unavailable ? 'Tente de novo em instantes.' : 'Não conseguimos gerar o código agora.'}</p>
      <Button size="sm" onClick={onRetry} loading={retrying}>
        Tentar de novo
      </Button>
    </div>
  )
  const semForma = !p.hasPix && !p.hasBoleto && !(p.hasCard && p.cardUrl !== null)
  return (
    <div className="af-pagar__methods">
      {semForma ? <section aria-label="Forma de pagamento" className="af-pagar__method">{tentar}</section> : null}
      {p.hasPix ? (
        <section aria-label="PIX" className="af-pagar__method">
          {p.pixPayload === null && !p.unavailable ? (
            tentar
          ) : pix ? (
            p.pixPayload !== null && p.pixQrSvg !== null ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- o QR é um SVG de dados gerado agora */}
                <img src={qrSrc(p.pixQrSvg)} alt="QR Code do PIX" className="af-pagar__qr" width={208} height={208} />
                <p className="af-pagar__label">PIX copia e cola</p>
                <p className="af-pagar__code" data-testid="pix-codigo">
                  {p.pixPayload}
                </p>
                <CopyButton text={p.pixPayload} label="Copiar código PIX" variant="primary" />
              </>
            ) : (
              tentar
            )
          ) : (
            <Button
              variant="primary"
              size="lg"
              icon={<QrCode size={18} />}
              onClick={() => {
                setPix(true)
                registrar()
              }}
            >
              Pagar com PIX
            </Button>
          )}
        </section>
      ) : null}
      {p.hasBoleto ? (
        <section aria-label="Boleto" className="af-pagar__method">
          {p.identificationField === null && p.bankSlipUrl === null && !p.unavailable ? (
            tentar
          ) : boleto ? (
            <>
              {p.identificationField !== null ? (
                <>
                  <p className="af-pagar__label">Linha digitável</p>
                  <p className="af-pagar__code" data-testid="boleto-linha">
                    {p.identificationField}
                  </p>
                  <CopyButton text={p.identificationField} label="Copiar linha digitável" />
                </>
              ) : p.bankSlipUrl === null ? (
                tentar
              ) : null}
              {p.bankSlipUrl !== null ? (
                <a href={p.bankSlipUrl} target="_blank" rel="noopener noreferrer" className="af-button af-button--secondary af-button--md" onClick={registrar}>
                  <span className="af-button__label">Abrir boleto em PDF</span>
                </a>
              ) : null}
            </>
          ) : (
            <Button
              variant={p.hasPix ? 'secondary' : 'primary'}
              size="lg"
              icon={<FileText size={18} />}
              onClick={() => {
                setBoleto(true)
                registrar()
              }}
            >
              Pagar com boleto
            </Button>
          )}
        </section>
      ) : null}
      {p.hasCard && p.cardUrl !== null ? (
        <section aria-label="Cartão" className="af-pagar__method">
          <a
            href={p.cardUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`af-button af-button--${p.hasPix || p.hasBoleto ? 'secondary' : 'primary'} af-button--lg`}
            onClick={registrar}
          >
            <span className="af-button__label">
              <span className="af-button__icon" aria-hidden="true">
                <CreditCard size={18} />
              </span>
              Pagar com cartão
            </span>
          </a>
        </section>
      ) : null}
    </div>
  )
}

export function PaginaPagamento({ token, inicial }: Props) {
  const [page, setPage] = useState<PublicPage | null>(inicial)
  const [aviso, setAviso] = useState<string | null>(null)
  const [pendente, iniciar] = useTransition()
  const ocupado = useRef(false)

  const principal = useRef<{ id: string; mes: string } | null>(null)
  const ultimaConferencia = useRef(0)
  const destaqueId = page?.state === 'pagar' ? page.main.paymentId : page?.state === 'em_analise' ? page.paymentId : undefined
  const destaqueMes = page?.state === 'pagar' ? page.main.month : page?.state === 'em_analise' ? page.month : undefined
  useEffect(() => {
    principal.current = destaqueId === undefined || destaqueMes === undefined ? null : { id: destaqueId, mes: destaqueMes }
  }, [destaqueId, destaqueMes])

  /** `antes`: o mês em destaque quando a conferência saiu; se ele sumiu e outro assumiu, o pagamento dele foi recebido. */
  const receber = useCallback((r: Resposta, quando: 'botao' | 'silencioso', antes: { id: string; mes: string } | null = null): void => {
    if (r.limited) {
      if (quando === 'botao') setAviso('Aguarde alguns segundos e tente de novo.')
      return
    }
    setPage(r.page)
    if (quando !== 'botao') {
      setAviso(null)
      return
    }
    if (r.page.state !== 'pagar') return setAviso(null)
    const trocou = antes !== null && r.page.main.paymentId !== antes.id && !r.page.others.some((o) => o.paymentId === antes.id)
    setAviso(trocou ? `Recebemos o pagamento de ${antes.mes}.` : 'Ainda não vimos o pagamento. Pode levar alguns minutos para aparecer.')
  }, [])

  // Voltou para a aba (por exemplo, do app do banco): confere uma vez, no máximo a cada 20 s. Nunca de tempos em tempos.
  const estado = page?.state
  useEffect(() => {
    if (estado !== 'pagar' && estado !== 'em_analise') return
    const aoVoltar = (): void => {
      const atual = principal.current
      if (document.visibilityState !== 'visible' || ocupado.current || atual === null) return
      if (Date.now() - ultimaConferencia.current < 20_000) return
      ocupado.current = true
      ultimaConferencia.current = Date.now()
      void jaPaguei(token, atual.id)
        .then((r) => receber(r, 'silencioso', atual))
        .finally(() => {
          ocupado.current = false
        })
    }
    document.addEventListener('visibilitychange', aoVoltar)
    return () => document.removeEventListener('visibilitychange', aoVoltar)
  }, [estado, token, receber])

  if (page === null) {
    return (
      <Card>
        <h1 className="af-pagar__title">Muitos acessos agora</h1>
        <p>Tente de novo em instantes.</p>
      </Card>
    )
  }
  if (page.state === 'indisponivel') {
    return (
      <Card>
        <h1 className="af-pagar__title">Link indisponível</h1>
        <p>Este link de pagamento não está disponível. Fale com quem enviou o link.</p>
      </Card>
    )
  }
  if (page.state === 'pago') {
    return (
      <Card>
        <p className="af-pagar__ok">
          <CircleCheck size={20} aria-hidden="true" /> Pagamento recebido
        </p>
        <h1 className="af-pagar__title">Obrigado, {page.businessName}.</h1>
        <p>
          Recebemos {brl(page.valueCents)} em {data(page.paidDay)}. Não precisa fazer mais nada.
        </p>
      </Card>
    )
  }
  if (page.state === 'em_analise') {
    return (
      <Card>
        <p className="af-pagar__ok">
          <CircleAlert size={20} aria-hidden="true" /> Pagamento em análise
        </p>
        <h1 className="af-pagar__title">{page.yearly ? 'Anuidade' : 'Mensalidade'} de {page.month}</h1>
        <p className="af-pagar__store">{page.businessName}</p>
        <p className="af-pagar__value">{brl(page.valueCents)}</p>
        <p>Recebemos o seu pagamento e ele está em análise. Não pague de novo. Quando for aprovado, esta página avisa.</p>
        <Button
          variant="ghost"
          loading={pendente}
          onClick={() =>
            iniciar(async () => {
              ultimaConferencia.current = Date.now()
              const r = await jaPaguei(token, page.paymentId)
              if (r.limited) return setAviso('Aguarde alguns segundos e tente de novo.')
              setPage(r.page)
              setAviso(r.page.state === 'em_analise' ? 'Ainda em análise. Pode levar alguns minutos.' : null)
            })
          }
        >
          Conferir de novo
        </Button>
        {aviso !== null ? <p role="status">{aviso}</p> : null}
      </Card>
    )
  }
  if (page.state === 'em_dia') {
    const proximo = page.nextPaymentId
    return (
      <Card>
        <p className="af-pagar__ok">
          <CircleCheck size={20} aria-hidden="true" /> Tudo certo
        </p>
        <h1 className="af-pagar__title">{page.businessName}</h1>
        {page.trial !== null ? <Teste t={page.trial} /> : null}
        <p>{page.trial !== null && page.trial.firstDueDate !== null ? 'Você não precisa pagar nada agora.' : page.nextDueDate !== null ? `Próxima mensalidade em ${data(page.nextDueDate)}.` : 'Não há mensalidade a pagar agora.'}</p>
        {proximo !== null ? (
          <Button
            loading={pendente}
            onClick={() =>
              iniciar(async () => {
                // Só abre o mês: ninguém disse que pagou, então não há "ainda não vimos o pagamento".
                const r = await verMes(token, proximo)
                receber(r, r.limited ? 'botao' : 'silencioso')
              })
            }
          >
            {page.trial !== null && page.trial.firstDueDate !== null ? 'Pagar a primeira já' : 'Pagar a próxima agora'}
          </Button>
        ) : null}
        {aviso !== null ? <p role="status">{aviso}</p> : null}
      </Card>
    )
  }

  const { main, others } = page
  const saudacao = page.ownerFirstName !== null ? `Olá, ${page.ownerFirstName}.` : 'Olá.'
  return (
    <div className="af-pagar__stack">
      <Card>
        <p className="af-pagar__hello">{saudacao}</p>
        <h1 className="af-pagar__title">{main.yearly ? 'Anuidade' : 'Mensalidade'} de {main.month}</h1>
        <p className="af-pagar__store">{page.businessName}</p>
        {page.trial !== null ? <Teste t={page.trial} /> : null}
        <p className="af-pagar__value" data-testid="valor">
          {brl(main.valueCents)}
        </p>
        <Vencimento p={main} />
        {main.fineInterestText !== '' ? <p className="af-pagar__fine">{main.fineInterestText}</p> : null}
        <Metodos key={main.paymentId} token={token} p={main} retrying={pendente} onRetry={() => iniciar(async () => receber(await recarregar(token, main.paymentId), 'silencioso'))} />
        <div className="af-pagar__paid">
          <Button variant="ghost" loading={pendente} onClick={() =>
              iniciar(async () => {
                ultimaConferencia.current = Date.now()
                receber(await jaPaguei(token, main.paymentId), 'botao', { id: main.paymentId, mes: main.month })
              })
            }>
            Já paguei
          </Button>
          {aviso !== null ? (
            <p role="status" className="af-pagar__notice">
              <CircleAlert size={16} aria-hidden="true" /> {aviso}
            </p>
          ) : null}
        </div>
      </Card>
      {others.length > 0 ? (
        <Card as="section" aria-label="Outras mensalidades em aberto">
          <h2 className="af-pagar__subtitle">Outras mensalidades em aberto</h2>
          <ul className="af-pagar__others">
            {others.map((o) => (
              <li key={o.paymentId}>
                <span>{o.month}</span>
                <span>vence em {data(o.dueDate)}</span>
                <strong>{brl(o.valueCents)}</strong>
              </li>
            ))}
          </ul>
          <p className="af-pagar__hint">Depois de pagar esta, a próxima aparece aqui.</p>
        </Card>
      ) : null}
    </div>
  )
}
