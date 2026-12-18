import type { FluxoEstado } from '../agendar/fluxo'

/*
 * Os passos da tela Serviços: a mesma máquina de escolhas da cascata do Início (`agendar/fluxo.ts`), uma escolha por tela.
 * Funções puras; quem guarda o passo atual é `AgendarPassos`.
 */

export type Passo = 'pet' | 'servicos' | 'unidade' | 'profissional' | 'horario' | 'confirmar'

/** Os passos que existem agora: sem o do pet quando há um só (ou nenhum), sem o da unidade fora de conta de várias (ou com uma só servindo) e sem o do profissional quando só um faz tudo. */
export function passosDe(s: FluxoEstado): Passo[] {
  const todos: Passo[] = ['pet', 'servicos', 'unidade', 'profissional', 'horario', 'confirmar']
  return todos.filter((p) => !(p === 'pet' && s.semPet) && !(p === 'unidade' && (!s.multi || s.semUnidade)) && !(p === 'profissional' && s.semProfissional))
}

/** O passo já tem escolha válida (o de confirmar nunca: ele se fecha marcando). */
export function completo(s: FluxoEstado, p: Passo): boolean {
  switch (p) {
    case 'pet':
      return s.petId !== null
    case 'servicos':
      return s.serviceIds.length > 0
    case 'unidade':
      return s.unitId !== null
    case 'profissional':
      return s.professionalChosen
    case 'horario':
      return s.startsAt !== null
    case 'confirmar':
      return false
  }
}

/** Onde a pessoa está: o passo pedido, ou o primeiro ainda em aberto se algo antes dele perdeu a escolha (horário tomado, profissional que saiu). */
export function passoValido(s: FluxoEstado, pedido: Passo): Passo {
  const passos = passosDe(s)
  const aberto = passos.find((p) => !completo(s, p)) ?? 'confirmar'
  return passos.indexOf(pedido) < 0 || passos.indexOf(pedido) > passos.indexOf(aberto) ? aberto : pedido
}

/** O passo seguinte; com os serviços já valendo para o pet escolhido (pedidos pelo endereço), o de serviços é pulado. */
export function proximoPasso(s: FluxoEstado, atual: Passo): Passo {
  const passos = passosDe(s)
  const pula = atual === 'pet' && s.pedidosDoPet === s.petId && s.serviceIds.length > 0
  return passos[passos.indexOf(atual) + (pula ? 2 : 1)] ?? atual
}
