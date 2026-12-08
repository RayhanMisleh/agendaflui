import { describe, expect, test } from 'vitest'
import { filtrarPedidos, fluxoReducer, iniciarFluxo, novaChave, podeAvancar, type FluxoAcao, type FluxoEstado } from '@/app/app/[slug]/(area)/agendar/fluxo'

const um = [{ id: 'thor', bookable: true }]
const dois = [
  { id: 'thor', bookable: true },
  { id: 'mel', bookable: true },
]
const rodar = (s: FluxoEstado, ...acoes: FluxoAcao[]) => acoes.reduce(fluxoReducer, s)
const novo = (o: Partial<Parameters<typeof iniciarFluxo>[0]> = {}) => iniciarFluxo({ key: 'k1', modo: 'novo', pets: um, ...o })

describe('iniciarFluxo', () => {
  test('um pet agendável: começa em servicos, sem passo de pet', () => {
    const s = novo()
    expect(s.passo).toBe('servicos')
    expect(s.passos).toEqual(['servicos', 'profissional', 'horario', 'confirmar'])
    expect(s.petId).toBe('thor')
  })

  test('dois pets: começa em pet; gato com gatos desligados não conta como agendável', () => {
    expect(novo({ pets: dois }).passo).toBe('pet')
    const s = novo({ pets: [{ id: 'thor', bookable: true }, { id: 'mel', bookable: false }] })
    expect(s.passos[0]).toBe('servicos')
  })

  test('só pets não agendáveis (loja desligou gatos): mantém o passo do pet em vez de ficar sem serviços', () => {
    const s = novo({ pets: [{ id: 'mel', bookable: false }] })
    expect(s.passo).toBe('pet')
    expect(s.passos[0]).toBe('pet')
    expect(s.petId).toBeNull()
  })

  test('pré-seleção de pet vai direto aos serviços; completa começa em horario', () => {
    expect(novo({ pets: dois, petId: 'mel' }).passo).toBe('servicos')
    const s = novo({ pets: dois, petId: 'mel', serviceIds: ['banho'], professionalId: 'ana' })
    expect(s.passo).toBe('horario')
    expect(s).toMatchObject({ petId: 'mel', serviceIds: ['banho'], professionalId: 'ana', professionalChosen: true })
  })

  test('pré-seleção sem profissional para no profissional; pet de outro cliente é ignorado', () => {
    expect(novo({ pets: dois, petId: 'mel', serviceIds: ['banho'] }).passo).toBe('profissional')
    expect(novo({ pets: dois, petId: 'alheio' }).passo).toBe('pet')
  })

  test('remarcar: passos profissional, horario, confirmar', () => {
    const s = iniciarFluxo({ key: 'k', modo: 'remarcar', pets: [] })
    expect(s.passos).toEqual(['profissional', 'horario', 'confirmar'])
    expect(s.passo).toBe('profissional')
  })

  test('um só profissional faz tudo: sem passo de profissional', () => {
    const s = novo({ singleProfessional: true, serviceIds: ['banho'] })
    expect(s.passos).not.toContain('profissional')
    expect(s.passo).toBe('horario')
  })
})

describe('fluxoReducer', () => {
  const completo = () =>
    rodar(novo({ pets: dois, petId: 'thor' }), { type: 'servico', serviceId: 'banho' }, { type: 'profissional', id: 'ana' }, { type: 'dia', date: '2026-11-28' }, { type: 'horario', iso: '2026-11-28T17:00:00.000Z', label: '14:00' })

  test('trocar o pet limpa serviços, profissional e horário', () => {
    const s = rodar(completo(), { type: 'pet', petId: 'mel' })
    expect(s).toMatchObject({ petId: 'mel', serviceIds: [], professionalId: null, professionalChosen: false, date: null, startsAt: null })
  })

  test('mudar serviço limpa profissional e horário; trocar dia limpa só o horário', () => {
    const a = rodar(completo(), { type: 'servico', serviceId: 'tosa' })
    expect(a).toMatchObject({ serviceIds: ['banho', 'tosa'], professionalId: null, professionalChosen: false, startsAt: null, date: '2026-11-28' })
    const b = rodar(completo(), { type: 'dia', date: '2026-11-29' })
    expect(b).toMatchObject({ date: '2026-11-29', startsAt: null, serviceIds: ['banho'], professionalId: 'ana' })
    const c = rodar(completo(), { type: 'profissional', id: null })
    expect(c).toMatchObject({ professionalId: null, professionalChosen: true, startsAt: null, date: '2026-11-28' })
  })

  test('tocar de novo no serviço tira da escolha', () => {
    expect(rodar(novo(), { type: 'servico', serviceId: 'banho' }, { type: 'servico', serviceId: 'banho' }).serviceIds).toEqual([])
  })

  test('ocupado volta ao horário com aviso e sugestões e mantém pet, serviços e profissional', () => {
    const sug = [{ iso: '2026-11-28T17:30:00.000Z', label: '14:30', date: '2026-11-28' }]
    const s = rodar(completo(), { type: 'avancar' }, { type: 'avancar' }, { type: 'ocupado', message: 'Esse horário acabou de ser ocupado. Escolha outro.', sugestoes: sug })
    expect(s.passo).toBe('horario')
    expect(s).toMatchObject({ petId: 'thor', serviceIds: ['banho'], professionalId: 'ana', startsAt: null, aviso: 'Esse horário acabou de ser ocupado. Escolha outro.', sugestoes: sug, direction: -1 })
  })

  test('sugestão de outro dia troca date e startsAt', () => {
    const sug = [{ iso: '2026-11-30T12:00:00.000Z', label: '09:00', date: '2026-11-30' }]
    const s = rodar(completo(), { type: 'ocupado', message: 'x', sugestoes: sug }, { type: 'horario', iso: '2026-11-30T12:00:00.000Z', label: '09:00' })
    expect(s).toMatchObject({ date: '2026-11-30', startsAt: '2026-11-30T12:00:00.000Z', startsLabel: '09:00', aviso: null, sugestoes: [] })
  })

  test('key não muda entre ações', () => {
    expect(completo().key).toBe('k1')
    expect(rodar(completo(), { type: 'pet', petId: 'mel' }, { type: 'avancar' }, { type: 'voltar' }).key).toBe('k1')
  })

  test('podeAvancar falso sem serviço; avancar não passa', () => {
    const s = novo()
    expect(podeAvancar(s)).toBe(false)
    expect(rodar(s, { type: 'avancar' }).passo).toBe('servicos')
    expect(podeAvancar(rodar(s, { type: 'servico', serviceId: 'banho' }))).toBe(true)
  })

  test('avancar, voltar e ir marcam a direção', () => {
    const s = rodar(novo(), { type: 'servico', serviceId: 'banho' }, { type: 'avancar' })
    expect(s).toMatchObject({ passo: 'profissional', direction: 1 })
    expect(rodar(s, { type: 'voltar' })).toMatchObject({ passo: 'servicos', direction: -1 })
    expect(rodar(s, { type: 'voltar' }, { type: 'voltar' }).passo).toBe('servicos')
    expect(rodar(completo(), { type: 'avancar' }, { type: 'avancar' }, { type: 'ir', passo: 'servicos' }).direction).toBe(-1)
  })

  test('profissional único: o passo some e voltar pula por cima dele', () => {
    const s = rodar(novo(), { type: 'servico', serviceId: 'banho' }, { type: 'avancar' }, { type: 'unico', id: 'ana' })
    expect(s).toMatchObject({ passo: 'horario', professionalId: 'ana', professionalChosen: true, semProfissional: true })
    expect(s.passos).not.toContain('profissional')
    expect(rodar(s, { type: 'voltar' }).passo).toBe('servicos')
    // mudar o serviço traz o passo de volta
    expect(rodar(s, { type: 'servico', serviceId: 'tosa' }).passos).toContain('profissional')
  })
})

describe('agendar começando pelo serviço (cartão do Início)', () => {
  const banhoPedido = [{ id: 'banho', name: 'Banho' }]
  const doThor = [
    { id: 'banho', locked: false },
    { id: 'tosa', locked: false },
  ]

  test('0 pets (loja sem nicho) ou 1 pet: o serviço já vem marcado e o fluxo abre no profissional', () => {
    const semNicho = iniciarFluxo({ key: 'k', modo: 'novo', pets: [], serviceIds: ['banho'] })
    expect(semNicho).toMatchObject({ passo: 'profissional', serviceIds: ['banho'], pedidos: [] })
    expect(novo({ serviceIds: ['banho'] })).toMatchObject({ passo: 'profissional', petId: 'thor', serviceIds: ['banho'] })
    // um só profissional faz: direto ao horário
    expect(novo({ serviceIds: ['banho'], singleProfessional: true, professionalId: 'ana' }).passo).toBe('horario')
  })

  test('1 pet com serviço que não é para ele: o aviso do servidor aparece e o fluxo abre nos serviços', () => {
    const s = novo({ serviceIds: [], aviso: 'Tosa não é oferecido para Thor.' })
    expect(s).toMatchObject({ passo: 'servicos', avisoFluxo: 'Tosa não é oferecido para Thor.' })
    // o aviso some quando a pessoa mexe nos serviços
    expect(rodar(s, { type: 'servico', serviceId: 'banho' }).avisoFluxo).toBeNull()
  })

  test('2+ pets: abre no pet, guardando o serviço; escolhido o pet e conferido, Continuar pula a lista de serviços', () => {
    const s = novo({ pets: dois, pedidos: banhoPedido })
    expect(s).toMatchObject({ passo: 'pet', serviceIds: [], pedidos: banhoPedido, pedidosDoPet: null })
    const escolhido = rodar(s, { type: 'pet', petId: 'mel' }, { type: 'ofertados', petId: 'mel', petName: 'Mel', servicos: doThor })
    expect(escolhido).toMatchObject({ passo: 'pet', petId: 'mel', serviceIds: ['banho'], pedidosDoPet: 'mel', avisoFluxo: null })
    const depois = rodar(escolhido, { type: 'avancar' })
    expect(depois).toMatchObject({ passo: 'profissional', direction: 1 })
    // voltar passa pela lista de serviços, com o pedido marcado
    expect(rodar(depois, { type: 'voltar' })).toMatchObject({ passo: 'servicos', serviceIds: ['banho'] })
  })

  test('serviço que não é oferecido ao pet escolhido cai com aviso e o fluxo para nos serviços', () => {
    const s = rodar(
      novo({ pets: dois, pedidos: banhoPedido }),
      { type: 'pet', petId: 'mel' },
      { type: 'ofertados', petId: 'mel', petName: 'Mel', servicos: [{ id: 'tosa', locked: false }] },
    )
    expect(s).toMatchObject({ serviceIds: [], avisoFluxo: 'Banho não é oferecido para Mel.' })
    // Continuar leva à lista de serviços do pet, e o aviso segue à vista lá
    expect(rodar(s, { type: 'avancar' })).toMatchObject({ passo: 'servicos', avisoFluxo: 'Banho não é oferecido para Mel.' })
    // trocar de pet tira o aviso até a lista do novo pet chegar
    expect(rodar(s, { type: 'pet', petId: 'thor' })).toMatchObject({ petId: 'thor', avisoFluxo: null, pedidosDoPet: null })
  })

  test('trocar de pet reaplica o pedido ao novo pet; mexer nos serviços descarta o pedido', () => {
    const base = rodar(novo({ pets: dois, pedidos: banhoPedido }), { type: 'pet', petId: 'mel' }, { type: 'ofertados', petId: 'mel', petName: 'Mel', servicos: [] })
    const outro = rodar(base, { type: 'pet', petId: 'thor' }, { type: 'ofertados', petId: 'thor', petName: 'Thor', servicos: doThor })
    expect(outro).toMatchObject({ petId: 'thor', serviceIds: ['banho'], avisoFluxo: null })
    const mexeu = rodar(outro, { type: 'servico', serviceId: 'tosa' })
    expect(mexeu.pedidos).toEqual([])
    // uma lista que chega atrasada não refaz a escolha
    expect(rodar(mexeu, { type: 'ofertados', petId: 'thor', petName: 'Thor', servicos: doThor }).serviceIds).toEqual(['banho', 'tosa'])
  })

  test('lista de outro pet (resposta atrasada) é ignorada', () => {
    const s = rodar(novo({ pets: dois, pedidos: banhoPedido }), { type: 'pet', petId: 'thor' })
    expect(rodar(s, { type: 'ofertados', petId: 'mel', petName: 'Mel', servicos: doThor })).toBe(s)
  })

  test('lista que chega depois do Continuar: o pedido é marcado no passo de serviços', () => {
    const s = rodar(novo({ pets: dois, pedidos: banhoPedido }), { type: 'pet', petId: 'thor' }, { type: 'avancar' })
    expect(s.passo).toBe('servicos')
    expect(rodar(s, { type: 'ofertados', petId: 'thor', petName: 'Thor', servicos: doThor })).toMatchObject({ passo: 'servicos', serviceIds: ['banho'] })
  })

  test('com o pet já escolhido pela URL o pedido não fica guardado (o servidor já filtrou)', () => {
    expect(novo({ pets: dois, petId: 'thor', serviceIds: ['banho'], pedidos: banhoPedido }).pedidos).toEqual([])
  })

  test('filtrarPedidos: oferecidos ficam; os outros caem com aviso, inclusive os do Clube', () => {
    const pedidos = [
      { id: 'banho', name: 'Banho' },
      { id: 'tosa', name: 'Tosa' },
      { id: 'hidra', name: 'Hidratação' },
      { id: 'spa', name: 'Spa' },
    ]
    expect(filtrarPedidos(pedidos.slice(0, 1), doThor, 'Thor')).toEqual({ ids: ['banho'], aviso: null })
    expect(filtrarPedidos(pedidos, [...doThor, { id: 'spa', locked: true }], 'Thor')).toEqual({
      ids: ['banho', 'tosa'],
      aviso: 'Hidratação não é oferecido para Thor. Spa é só para quem é do Clube.',
    })
    expect(filtrarPedidos(pedidos.slice(1, 3), [], 'Mel').aviso).toBe('Tosa e Hidratação não são oferecidos para Mel.')
    expect(filtrarPedidos(pedidos.slice(0, 3), [], null).aviso).toBe('Banho, Tosa e Hidratação não são oferecidos.')
  })
})

describe('remarcar com o profissional que saiu', () => {
  test('volta ao passo do profissional, limpa a escolha e explica', () => {
    const s = iniciarFluxo({ key: 'k', modo: 'remarcar', pets: [], petId: 'thor', serviceIds: ['banho'], professionalId: 'ana' })
    expect(s.passo).toBe('horario')
    const n = rodar(s, { type: 'profissionalSaiu', message: 'Ana não atende mais este serviço. Escolha outro profissional.' })
    expect(n).toMatchObject({ passo: 'profissional', direction: -1, professionalId: null, professionalChosen: false, avisoFluxo: 'Ana não atende mais este serviço. Escolha outro profissional.' })
    expect(podeAvancar(n)).toBe(false)
    expect(rodar(n, { type: 'profissional', id: 'bia' }, { type: 'avancar' })).toMatchObject({ passo: 'horario', professionalId: 'bia', avisoFluxo: null })
  })
})

test('novaChave tem o formato aceito pelo domínio', () => {
  expect(novaChave()).toMatch(/^[A-Za-z0-9_-]{1,80}$/)
})
