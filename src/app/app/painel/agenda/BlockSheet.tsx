'use client'
import { useState } from 'react'
import type { AgendaPage } from '@/server/domain/scheduling/agenda-page'
import { Checkbox, Field, Input, Select, Sheet, labelOfMinute } from '@/ui/components'
import { PainelForm } from '../_lib/PainelForm'
import type { EstadoPainel } from '../_lib/PainelForm'
import { bloquearHorario } from '../equipe/actions'
import { camposDoBloqueio, minutoDe, opcoesDeHora } from './bloqueio-horas'

const ROTULOS = { startDate: 'Dia', startTime: 'Início', endDate: 'Fim', endTime: 'Fim', reason: 'Motivo' }

/** O que a grade já sabe do bloqueio: quem, o dia e as horas (o fim pode cair no dia seguinte, no bloqueio do dia todo). */
export type BloqueioPrefill = { professionalId: string; date: string; startTime: string; endDate: string; endTime: string }

function Formulario({ page, professionalSingular, prefill, onDone }: { page: AgendaPage; professionalSingular: string; prefill: BloqueioPrefill | null; onDone: () => void }) {
  const dono = page.scope === 'own' ? (page.ownProfessionalId ?? '') : prefill?.professionalId || (page.selected.length === 1 ? (page.selected[0] ?? '') : page.professionals.length === 1 ? (page.professionals[0]?.id ?? '') : '')
  const inicioInicial = prefill ? minutoDe(prefill.startTime) : 720
  const fimInicial = prefill ? (prefill.endDate !== prefill.date && prefill.endTime === '00:00' ? 1440 : minutoDe(prefill.endTime)) : 780
  const [dia, setDia] = useState(prefill?.date ?? page.date)
  const [inteiro, setInteiro] = useState(prefill !== null && inicioInicial === 0 && fimInicial === 1440)
  const [inicio, setInicio] = useState(inicioInicial)
  const [fim, setFim] = useState(fimInicial)
  const campos = camposDoBloqueio(dia, inteiro, inicio, fim)
  const inicial: EstadoPainel = { ok: false, message: null, fields: {}, values: { id: dono } }
  return (
    <PainelForm action={bloquearHorario} initial={inicial} submit={(s) => (s.values.affected && !s.ok ? 'Bloquear mesmo assim' : 'Bloquear horário')} onDone={onDone} labels={ROTULOS}>
      {(state) => {
        const v = state.values
        const atinge = !state.ok && v.affected && v.confirm
        return (
          <>
            {page.scope === 'all' ? (
              <Field label={professionalSingular}>
                <Select name="id" defaultValue={v.id ?? dono} required>
                  <option value="" disabled>
                    Escolha…
                  </option>
                  {page.professionals.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <input type="hidden" name="id" value={dono} />
            )}
            {atinge ? <input type="hidden" name="confirm" value={v.confirm} /> : null}
            {Object.entries(campos).map(([nome, valor]) => (
              <input key={nome} type="hidden" name={nome} value={valor} />
            ))}
            <Field label="Dia" error={state.fields.startDate}>
              <Input type="date" value={dia} onChange={(e) => setDia(e.target.value)} required />
            </Field>
            <Checkbox checked={inteiro} onChange={(e) => setInteiro(e.target.checked)} label="Dia inteiro" />
            {inteiro ? null : (
              <div className="af-formgrid">
                <Field label="Início" error={state.fields.startTime}>
                  <Select
                    value={inicio}
                    onChange={(e) => {
                      const novo = Number(e.target.value)
                      setInicio(novo)
                      if (fim <= novo) setFim(Math.min(novo + 60, 1440))
                    }}
                  >
                    {opcoesDeHora(page.step, 0, 1435, inicio).map((m) => (
                      <option key={m} value={m}>
                        {labelOfMinute(m)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Fim" error={state.fields.endTime ?? state.fields.endDate}>
                  <Select value={fim} onChange={(e) => setFim(Number(e.target.value))}>
                    {opcoesDeHora(page.step, 5, 1440, fim).map((m) => (
                      <option key={m} value={m}>
                        {labelOfMinute(m)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            )}
            <Field label="Motivo" hint="Opcional. Só a equipe vê." error={state.fields.reason}>
              <Input name="reason" defaultValue={v.reason ?? ''} maxLength={200} autoComplete="off" />
            </Field>
          </>
        )
      }}
    </PainelForm>
  )
}

/** Bloquear horário: folga ou compromisso. Se cobrir atendimentos, avisa quantos e pede a confirmação. */
export function BlockSheet({ open, onClose, page, professionalSingular, prefill }: { open: boolean; onClose: () => void; page: AgendaPage; professionalSingular: string; prefill: BloqueioPrefill | null }) {
  return (
    <Sheet open={open} onClose={onClose} title="Bloquear horário">
      <Formulario key={prefill ? `${prefill.professionalId}-${prefill.date}-${prefill.startTime}-${prefill.endTime}` : 'novo'} page={page} professionalSingular={professionalSingular} prefill={prefill} onDone={onClose} />
    </Sheet>
  )
}
