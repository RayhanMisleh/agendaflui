import { CalendarCheck } from 'lucide-react'
import { GoogleButton } from '@/ui/components'
import { GoogleAviso } from '@/app/app/google/GoogleAviso'
import type { AgendaDoCliente } from './agenda'

/**
 * Google Agenda do cliente. Ligada: os horários entram, mudam e saem da agenda dele sozinhos. Desligada: "Conectar Google
 * Agenda" (uma vez só; volta para esta mesma tela). `codigo`: o resultado do Google na volta (`?google=`).
 */
export function GoogleAgenda({ agenda, slug, volta, codigo }: { agenda: AgendaDoCliente | null; slug: string; volta: string; codigo?: string }) {
  if (agenda === null) return null
  return (
    <div className="af-cl-gcal">
      {/* Ligou agora: o status abaixo já diz isso. */}
      {codigo && !(codigo === 'agenda_ligada' && agenda.state === 'on') ? <GoogleAviso codigo={codigo} /> : null}
      {agenda.state === 'on' ? (
        <p className="af-cl-gcal__on" role="status">
          <CalendarCheck size={18} aria-hidden="true" />
          <span>Na agenda “Agenda Flui” do seu Google. Se remarcar ou cancelar, ela muda sozinha.</span>
        </p>
      ) : (
        <>
          <GoogleButton enabled fluxo="agenda" slug={slug} volta={volta} label={agenda.state === 'revoked' ? 'Conectar Google Agenda de novo' : 'Conectar Google Agenda'} />
          <p className="af-cl-gcal__hint">Seus horários entram sozinhos numa agenda “Agenda Flui” no seu Google e acompanham remarcações e cancelamentos.</p>
        </>
      )}
    </div>
  )
}
