import type { GridColumn } from '@/ui/components'

/** Um atendimento na grade, com o que não importa ao teste já preenchido. */
export const slip = (id: string, professionalId: string, topMin: number, extra: Partial<GridColumn['slips'][number]> = {}): GridColumn['slips'][number] => ({
  id,
  professionalId,
  colorIndex: 0,
  status: 'CONFIRMED',
  customerName: `Cliente ${id}`,
  petName: null,
  squeezeIn: false,
  services: 'Banho',
  startLabel: '14:00',
  endLabel: '15:00',
  box: { id, topMin, heightMin: 60, lane: 0, lanes: 1 },
  attention: false,
  draggable: false,
  ...extra,
})
