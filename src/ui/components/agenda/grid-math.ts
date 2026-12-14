/*
 * Contas da grade da agenda, puras e sem navegador: tudo em minutos de relógio da conta desde a meia-noite (o servidor já
 * resolveu o fuso). A altura de uma hora mora no CSS (`--af-ph`); aqui só se usa a razão entre o clique e a altura da coluna.
 */
import type { AppointmentStatus } from '@/server/db/generated/client'
import type { SlipBox } from '@/server/domain/scheduling/agenda-layout'

/** O minuto sob um clique: `offsetY` é a distância do topo da coluna, `heightPx` a altura dela, que cobre `startMin` a `endMin`. */
export function minuteAtOffset(offsetY: number, heightPx: number, startMin: number, endMin: number): number {
  if (heightPx <= 0) return startMin
  const raw = startMin + (offsetY / heightPx) * (endMin - startMin)
  return Math.min(endMin, Math.max(startMin, raw))
}

/** O clique vale o começo da vaga em que caiu: arredonda para baixo ao passo da conta, sem sair da janela (sobra um passo). */
export function snapClick(minute: number, step: number, startMin: number, endMin: number): number {
  const s = step > 0 ? step : 30
  const snapped = Math.floor(minute / s) * s
  return Math.max(startMin, Math.min(snapped, Math.max(startMin, endMin - s)))
}

/** O arrasto vira um intervalo: começa no passo de baixo do menor ponto, termina no passo de cima do maior, com pelo menos um passo. */
export function selectionRange(a: number, b: number, step: number, startMin: number, endMin: number): { startMin: number; endMin: number } {
  const s = step > 0 ? step : 30
  const start = Math.max(startMin, Math.floor(Math.min(a, b) / s) * s)
  let end = Math.min(endMin, Math.ceil(Math.max(a, b) / s) * s)
  if (end - start < s) end = Math.min(endMin, start + s)
  return { startMin: start, endMin: end }
}

/** O que o clique ainda pode marcar: dia anterior a hoje, ou hoje antes do minuto de agora, já passou. Datas `AAAA-MM-DD` comparam como texto. */
export function isPastMinute(date: string, minute: number, today: string, nowMin: number | null): boolean {
  if (date < today) return true
  return date === today && nowMin !== null && minute < nowMin
}

/** Posição de uma caixa na coluna: tudo em variáveis, e é o CSS que traduz minutos em pixels pela altura da hora. */
export function boxVars(box: SlipBox): Record<`--${string}`, string> {
  return { '--m': String(box.topMin), '--len': String(box.heightMin), '--lane': String(box.lane), '--lanes': String(box.lanes) }
}

/** A cor do cartão: a situação quando só um profissional aparece; o profissional quando vários dividem a grade. Retorna a variável CSS. */
export function slipColor(status: AppointmentStatus, colorIndex: number, byProfessional: boolean): string {
  if (byProfessional) return `var(--af-pc-${((colorIndex % 8) + 8) % 8})`
  switch (status) {
    case 'PENDING':
      return 'var(--accent)'
    case 'CONFIRMED':
      return 'var(--brand)'
    case 'COMPLETED':
      return 'var(--success)'
    default:
      return 'var(--ink-muted)'
  }
}

/** Onde abrir o menu rápido no computador: ao lado do clique, sem sair da tela. `origin` diz de que canto ele cresce. */
export function popoverPosition(o: { x: number; y: number; width: number; height: number; vw: number; vh: number; margin?: number; gap?: number }): { left: number; top: number; origin: string } {
  const margin = o.margin ?? 8
  const gap = o.gap ?? 8
  const right = o.x + gap + o.width <= o.vw - margin
  const below = o.y + gap + o.height <= o.vh - margin
  const left = right ? o.x + gap : Math.max(margin, o.x - gap - o.width)
  const top = below ? o.y + gap : Math.max(margin, o.y - gap - o.height)
  return { left, top, origin: `${below ? 'top' : 'bottom'} ${right ? 'left' : 'right'}` }
}

/** O que fica fora do expediente dentro da janela: tudo, se a coluna não tem expediente; senão a janela menos os turnos. */
export function offHours(working: { startMin: number; endMin: number }[], startMin: number, endMin: number): { startMin: number; endMin: number }[] {
  const off: { startMin: number; endMin: number }[] = []
  let cursor = startMin
  for (const w of [...working].filter((x) => x.endMin > x.startMin).sort((a, b) => a.startMin - b.startMin)) {
    if (w.startMin > cursor) off.push({ startMin: cursor, endMin: Math.min(w.startMin, endMin) })
    cursor = Math.max(cursor, w.endMin)
    if (cursor >= endMin) break
  }
  if (cursor < endMin) off.push({ startMin: cursor, endMin })
  return off.filter((r) => r.endMin > r.startMin)
}
