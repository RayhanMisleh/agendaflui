import type { ReactNode } from 'react'
import { CalendarPlus, House, ListChecks } from 'lucide-react'
import { Bubbles, Button, Celebration, LinkButton } from '@/ui/components'
import { formatMoney } from '@/ui/format'
import type { ResumoDoAgendamento } from './BlocoResumo'

export type Marcado = { id: string; status: 'PENDING' | 'CONFIRMED' }

export function tituloDaComemoracao(m: Pick<Marcado, 'status'>, remarcado: boolean): string {
  if (remarcado) return 'Horário remarcado'
  return m.status === 'PENDING' ? 'Pedido de horário enviado' : 'Horário marcado'
}

/**
 * O momento de celebração depois de marcar, no lugar da cascata: dia e hora em destaque, o resumo e os próximos passos.
 * `agenda`: o bloco da Google Agenda (conectar ou "na sua agenda"), já montado pela página. Marcando, "Agendar outro horário"
 * recomeça a cascata; remarcando, a volta é ao Início.
 */
export function Comemoracao({
  slug,
  marcado,
  remarcado,
  dia,
  hora,
  resumo,
  agenda,
  onNovo,
}: {
  slug: string
  marcado: Marcado
  remarcado: boolean
  dia: string
  hora: string
  resumo: ResumoDoAgendamento
  agenda: ReactNode
  onNovo: () => void
}) {
  return (
    <section className="af-cl-casc__done" aria-labelledby="casc-sucesso">
      <div className="af-cl-done__hero">
        <Bubbles on="brand" />
        <Celebration play />
        <h3 id="casc-sucesso" className="af-cl-done__title">
          {tituloDaComemoracao(marcado, remarcado)}
        </h3>
        {marcado.status === 'PENDING' ? <p className="af-cl-done__sub">A loja confirma e avisa você por e-mail.</p> : null}
        <p className="af-cl-done__when">
          <span>{dia}</span>
          <span className="af-cl-done__time af-tabular">{hora}</span>
        </p>
      </div>
      <dl className="af-cl-casc__summary">
        {resumo.pet ? (
          <div className="af-cl-casc__row">
            <dt>Pet</dt>
            <dd>{resumo.pet}</dd>
          </div>
        ) : null}
        <div className="af-cl-casc__row">
          <dt>Serviços</dt>
          <dd>{resumo.servicos.map((s) => s.name).join(', ')}</dd>
        </div>
        <div className="af-cl-casc__row">
          <dt>Com</dt>
          <dd>{resumo.profissional}</dd>
        </div>
        {resumo.totalCents !== null ? (
          <div className="af-cl-casc__row">
            <dt>Total</dt>
            <dd className="af-tabular">
              <strong>{formatMoney(resumo.totalCents)}</strong>
            </dd>
          </div>
        ) : null}
      </dl>
      <div className="af-cl-done__actions">
        {agenda}
        <LinkButton href={`/${slug}/horarios/${marcado.id}`} variant="secondary" size="lg" icon={<ListChecks size={18} />}>
          Ver detalhes
        </LinkButton>
        {remarcado ? (
          <LinkButton href={`/${slug}`} variant="ghost" size="lg" icon={<House size={18} />}>
            Voltar ao início
          </LinkButton>
        ) : (
          <Button variant="ghost" size="lg" icon={<CalendarPlus size={18} />} onClick={onNovo}>
            Agendar outro horário
          </Button>
        )}
      </div>
    </section>
  )
}
