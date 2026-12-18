'use client'
import { Ban, Check, CircleCheck, Clock, MessageCircle, XCircle } from 'lucide-react'
import type { AgendaPage, PageListItem } from '@/server/domain/scheduling/agenda-page'
import { AppointmentStatusBadge, Button, EmptyState, slipColor, useToast, whatsappHref } from '@/ui/components'
import { formatDuration, formatLongDate, formatMoney } from '@/ui/format'
import { AcaoDeLinha } from '../_lib/AcaoDeLinha'
import { mudarSituacao } from './actions'
import type { Decisao } from './AppointmentSheet'

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

function Cartao({ item, telefone, mostrarProfissional, porProfissional, onOpen, onDecidir }: { item: PageListItem; telefone: string | null; mostrarProfissional: boolean; porProfissional: boolean; onOpen: (id: string) => void; onDecidir: (id: string, d: Decisao) => void }) {
  const aberto = item.status === 'PENDING' || item.status === 'CONFIRMED'
  const cancelado = item.status === 'CANCELED'
  const principal = item.petName ?? item.customerName
  const toast = useToast()
  return (
    <article className="af-lcard" data-status={item.status} style={{ '--ec': slipColor(item.status, item.colorIndex, porProfissional) } as React.CSSProperties}>
      <button type="button" className="af-lcard__main" onClick={() => onOpen(item.id)} aria-label={`Detalhes de ${principal}, ${item.startLabel}`}>
        <span className="af-lcard__head">
          <span>
            <span className="af-lcard__time">{item.startLabel}</span>
            <span className="af-lcard__dur">
              <Clock size={12} aria-hidden="true" />
              {formatDuration(item.durationMin)}
            </span>
          </span>
          <AppointmentStatusBadge status={item.status} />
        </span>
        <span className={cancelado ? 'af-lcard__who af-lcard__who--canceled' : 'af-lcard__who'}>
          <strong>{principal}</strong>
          {item.petName ? <span>{item.customerName}</span> : null}
          {mostrarProfissional ? <span>Com {item.professionalName}</span> : null}
          {item.unit ? <span>{item.unit.name}</span> : null}
        </span>
        <span className="af-lcard__what">
          <span className="af-lcard__services">{item.services}</span>
          {item.squeezeIn ? <span className="af-lcard__tag">Encaixe</span> : null}
          <span className="af-lcard__price">{formatMoney(item.totalCents)}</span>
        </span>
      </button>
      {aberto || telefone ? (
        <div className="af-lcard__actions">
          {telefone ? (
            <a className="af-lcard__zap" href={whatsappHref(telefone)} target="_blank" rel="noreferrer" aria-label={`Chamar ${item.customerName} no WhatsApp`}>
              <MessageCircle size={18} aria-hidden="true" />
            </a>
          ) : null}
          {item.status === 'PENDING' ? (
            <AcaoDeLinha action={mudarSituacao} campos={{ id: item.id, to: 'confirm' }} variant="primary" icon={<Check size={16} />}>
              Confirmar
            </AcaoDeLinha>
          ) : null}
          {item.canFinish ? (
            <AcaoDeLinha action={mudarSituacao} campos={{ id: item.id, to: 'complete' }} variant="primary" icon={<CircleCheck size={16} />} onDone={() => toast({ tone: 'success', message: `Atendimento de ${principal} concluído. Abra-o para desfazer.` })}>
              Concluir
            </AcaoDeLinha>
          ) : null}
          {aberto ? (
            <Button size="sm" variant="ghost" icon={<XCircle size={16} />} onClick={() => onDecidir(item.id, 'cancel')}>
              Cancelar
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}

/** A lista: um grupo por dia, cartões com as ações da situação à vista; os bloqueios do dia vêm numa seção à parte. */
export function AgendaLista({ page, onOpen, onOpenBlock, onDecidir, porProfissional }: { page: AgendaPage; onOpen: (id: string) => void; onOpenBlock: (blockId: string, date: string) => void; onDecidir: (id: string, d: Decisao) => void; porProfissional: boolean }) {
  const dias = page.list
  if (dias.length === 0) {
    return <EmptyState title="Nenhum atendimento neste período." />
  }
  const varios = page.scope === 'all' && page.professionals.length > 1
  return (
    <div className="af-list">
      {dias.map((d) => {
        const total = d.items.filter((i) => i.status !== 'CANCELED').length
        return (
          <section key={d.date} className="af-list__day" aria-label={capital(formatLongDate(d.date))}>
            <h3 className="af-list__title">
              {capital(formatLongDate(d.date).replace('-feira', ''))} <span>· {total === 1 ? '1 atendimento' : `${total} atendimentos`}{d.isToday ? ' · hoje' : ''}</span>
            </h3>
            {d.items.length > 0 ? (
              <div className="af-list__grid">
                {d.items.map((i) => (
                  <Cartao key={i.id} item={i} telefone={page.details[i.id]?.customer.phoneLabel ?? null} mostrarProfissional={varios} porProfissional={porProfissional} onOpen={onOpen} onDecidir={onDecidir} />
                ))}
              </div>
            ) : null}
            {d.blocks.length > 0 ? (
              <div className="af-list__blocks">
                <p className="af-list__sub">Bloqueios</p>
                <div className="af-list__grid">
                  {d.blocks.map((b) => (
                    <button key={b.id} type="button" className="af-lblock" onClick={() => onOpenBlock(b.id, d.date)}>
                      <Ban size={16} aria-hidden="true" />
                      <span>
                        <strong>
                          {b.startLabel} – {b.endLabel}
                        </strong>
                        <span>
                          {b.label}
                          {varios ? ` · ${b.professionalName}` : ''}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}
