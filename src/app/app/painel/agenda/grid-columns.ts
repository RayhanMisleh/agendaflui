import type { AgendaPage } from '@/server/domain/scheduling/agenda-page'
import type { GridColumn } from '@/ui/components'
import { weekdayName } from '@/ui/format'

/** Dia: uma coluna por profissional visível. */
export function colunasDoDia(page: AgendaPage): GridColumn[] {
  return page.columns.map((c) => ({
    key: c.id,
    date: page.date,
    professionalId: c.id,
    title: c.name,
    subtitle: '',
    avatarUrl: c.avatarUrl,
    colorIndex: c.colorIndex,
    isToday: page.date === page.today,
    closed: page.closed.closed || c.working.length === 0,
    inactive: c.inactive,
    working: c.working,
    slips: c.slips,
    blocks: c.blocks,
  }))
}

/** Semana: uma coluna por dia (segunda a domingo), com os atendimentos dos profissionais filtrados. */
export function colunasDaSemana(page: AgendaPage): GridColumn[] {
  return page.weekColumns.map((c) => ({
    key: c.date,
    date: c.date,
    professionalId: null,
    title: weekdayName(c.weekday).slice(0, 3),
    subtitle: String(Number(c.date.slice(8, 10))),
    avatarUrl: null,
    colorIndex: 0,
    isToday: c.isToday,
    closed: c.closed || c.working.length === 0,
    inactive: false,
    working: c.working,
    slips: c.slips,
    blocks: c.blocks,
  }))
}

/** Vários profissionais na grade: a cor é a do profissional; com um só, a da situação. */
export function porProfissional(page: AgendaPage): boolean {
  return (page.selected.length > 0 ? page.selected.length : page.professionals.length) > 1
}
