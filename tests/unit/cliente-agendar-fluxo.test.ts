import { describe, expect, test } from 'vitest'
import { filtrarPedidos, fluxoReducer, iniciarFluxo, novaChave, blocosDe, periodoDe, type FluxoAcao, type FluxoEstado } from '@/app/app/[slug]/(area)/agendar/fluxo'

const um = [{ id: 'thor', bookable: true }]
const dois = [
  { id: 'thor', bookable: true },
  { id: 'mel', bookable: true },
]
const rodar = (s: FluxoEstado, ...acoes: FluxoAcao[]) => acoes.reduce(fluxoReducer, s)
const novo = (o: Partial<Parameters<typeof iniciarFluxo>[0]> = {}) => iniciarFluxo({ key: 'k1', modo: 'novo', pets: um, ...o })

describe('iniciarFluxo e blocosDe', () => {
  test('um pet agendável: sem bloco de pet, começa nos serviços', () => {
    const s = novo()
    expect(s.petId).toBe('thor')
    expect(blocosDe(s)).toEqual({ pet: false, servicos: true, profissional: false, dia: false, resumo: false })
  })

  test('dois pets: bloco de pet; só depois de escolher o pet vêm os serviços; gato com gatos desligados não conta', () => {
    expect(blocosDe(novo({ pets: dois }))).toMatchObject({ pet: true, servicos: false })
    expect(blocosDe(rodar(novo({ pets: dois }), { type: 'pet', petId: 'mel' }))).toMatchObject({ pet: true, servicos: true })
    expect(blocosDe(novo({ pets: [{ id: 'thor', bookable: true }, { id: 'mel', bookable: false }] })).pet).toBe(false)
  })

  test('só pets não agendáveis (loja desligou gatos): mantém o bloco do pet em vez de ficar sem serviços', () => {
    const s = novo({ pets: [{ id: 'mel', bookable: false }] })
    expect(blocosDe(s)).toMatchObject({ pet: true, servicos: false })
    expect(s.petId).toBeNull()
  })

  test('cada escolha faz surgir o bloco seguinte, e o que já foi decidido continua à vista', () => {
    let s = novo()
    s = rodar(s, { type: 'servico', serviceId: 'banho' })
    expect(blocosDe(s)).toMatchObject({ servicos: true, profissional: true, dia: false })
    s = rodar(s, { type: 'profissional', id: 'ana' })
    expect(blocosDe(s)).toMatchObject({ servicos: true, profissional: true, dia: true, resumo: false })
    s = rodar(s, { type: 'dia', date: '2026-11-28' }, { type: 'horario', iso: '2026-11-28T17:00:00.000Z', label: '14:00' })
    expect(blocosDe(s)).toMatchObject({ dia: true, resumo: true })
  })

  test('pré-seleção completa já mostra tudo até o dia; pet de outro cliente é ignorado', () => {
    const s = novo({ pets: dois, petId: 'mel', serviceIds: ['banho'], professionalId: 'ana' })
    expect(s).toMatchObject({ petId: 'mel', serviceIds: ['banho'], professionalId: 'ana', professionalChosen: true })
    expect(blocosDe(s).dia).toBe(true)
    expect(novo({ pets: dois, petId: 'alheio' }).petId).toBeNull()
  })

  test('remarcar: só profissional, dia e resumo', () => {
    const s = iniciarFluxo({ key: 'k', modo: 'remarcar', pets: [], petId: 'thor', serviceIds: ['banho'], professionalId: 'ana' })
    expect(blocosDe(s)).toEqual({ pet: false, servicos: false, profissional: true, dia: true, resumo: false })
  })

  test('um só profissional faz tudo: o bloco do profissional some', () => {
    const s = novo({ singleProfessional: true, serviceIds: ['banho'] })
    expect(blocosDe(s)).toMatchObject({ profissional: false, dia: true })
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

  test('ocupado limpa o horário, avisa com sugestões, sobe a rodada e mantém o resto', () => {
    const sug = [{ iso: '2026-11-28T17:30:00.000Z', label: '14:30', date: '2026-11-28' }]
    const s = rodar(completo(), { type: 'ocupado', message: 'Esse horário acabou de ser ocupado. Escolha outro.', sugestoes: sug })
    expect(s).toMatchObject({ petId: 'thor', serviceIds: ['banho'], professionalId: 'ana', date: '2026-11-28', startsAt: null, aviso: 'Esse horário acabou de ser ocupado. Escolha outro.', sugestoes: sug, rodada: 1 })
    expect(blocosDe(s).resumo).toBe(false)
  })

  test('sugestão de outro dia troca date e startsAt', () => {
    const sug = [{ iso: '2026-11-30T12:00:00.000Z', label: '09:00', date: '2026-11-30' }]
    const s = rodar(completo(), { type: 'ocupado', message: 'x', sugestoes: sug }, { type: 'horario', iso: '2026-11-30T12:00:00.000Z', label: '09:00' })
    expect(s).toMatchObject({ date: '2026-11-30', startsAt: '2026-11-30T12:00:00.000Z', startsLabel: '09:00', aviso: null, sugestoes: [] })
  })

  test('key não muda entre ações', () => {
    expect(completo().key).toBe('k1')
    expect(rodar(completo(), { type: 'pet', petId: 'mel' }).key).toBe('k1')
  })

  test('profissional único: escolhido sozinho e o bloco some; mudar o serviço o traz de volta', () => {
    const s = rodar(novo(), { type: 'servico', serviceId: 'banho' }, { type: 'unico', id: 'ana' })
    expect(s).toMatchObject({ professionalId: 'ana', professionalChosen: true, semProfissional: true })
    expect(blocosDe(s)).toMatchObject({ profissional: false, dia: true })
    expect(blocosDe(rodar(s, { type: 'servico', serviceId: 'tosa' })).profissional).toBe(true)
  })
})

test('periodoDe separa manhã, tarde e noite', () => {
  expect(['08:00', '11:45', '12:00', '17:59', '18:00', '20:30'].map(periodoDe)).toEqual(['Manhã', 'Manhã', 'Tarde', 'Tarde', 'Noite', 'Noite'])
})

describe('agendar começando pelo serviço (cartão do Início)', () => {
  const banhoPedido = [{ id: 'banho', name: 'Banho' }]
  const doThor = [
    { id: 'banho', locked: false },
    { id: 'tosa', locked: false },
  ]

  test('0 pets (loja sem nicho) ou 1 pet: o serviço já vem marcado e o profissional é o próximo bloco', () => {
    const semNicho = iniciarFluxo({ key: 'k', modo: 'novo', pets: [], serviceIds: ['banho'] })
    expect(semNicho).toMatchObject({ serviceIds: ['banho'], pedidos: [] })
    expect(blocosDe(semNicho)).toMatchObject({ profissional: true, dia: false })
    expect(novo({ serviceIds: ['banho'] })).toMatchObject({ petId: 'thor', serviceIds: ['banho'] })
    // um só profissional faz: direto ao dia
    expect(blocosDe(novo({ serviceIds: ['banho'], singleProfessional: true, professionalId: 'ana' })).dia).toBe(true)
  })

  test('1 pet com serviço que não é para ele: o aviso do servidor aparece e a cascata abre nos serviços', () => {
    const s = novo({ serviceIds: [], aviso: 'Tosa não é oferecido para Thor.' })
    expect(s).toMatchObject({ avisoFluxo: 'Tosa não é oferecido para Thor.' })
    expect(blocosDe(s).profissional).toBe(false)
    // o aviso some quando a pessoa mexe nos serviços
    expect(rodar(s, { type: 'servico', serviceId: 'banho' }).avisoFluxo).toBeNull()
  })

  test('2+ pets: abre no pet, guardando o serviço; escolhido o pet e conferido, o serviço já vem marcado', () => {
    const s = novo({ pets: dois, pedidos: banhoPedido })
    expect(s).toMatchObject({ serviceIds: [], pedidos: banhoPedido, pedidosDoPet: null })
    expect(blocosDe(s).servicos).toBe(false)
    const escolhido = rodar(s, { type: 'pet', petId: 'mel' }, { type: 'ofertados', petId: 'mel', petName: 'Mel', servicos: doThor })
    expect(escolhido).toMatchObject({ petId: 'mel', serviceIds: ['banho'], pedidosDoPet: 'mel', avisoFluxo: null })
    expect(blocosDe(escolhido)).toMatchObject({ servicos: true, profissional: true })
  })

  test('serviço que não é oferecido ao pet escolhido cai com aviso e a cascata fica nos serviços', () => {
    const s = rodar(
      novo({ pets: dois, pedidos: banhoPedido }),
      { type: 'pet', petId: 'mel' },
      { type: 'ofertados', petId: 'mel', petName: 'Mel', servicos: [{ id: 'tosa', locked: false }] },
    )
    expect(s).toMatchObject({ serviceIds: [], avisoFluxo: 'Banho não é oferecido para Mel.' })
    expect(blocosDe(s)).toMatchObject({ servicos: true, profissional: false })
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
  test('limpa a escolha, volta a mostrar o profissional e explica', () => {
    const s = iniciarFluxo({ key: 'k', modo: 'remarcar', pets: [], petId: 'thor', serviceIds: ['banho'], professionalId: 'ana' })
    expect(blocosDe(s).dia).toBe(true)
    const n = rodar(s, { type: 'profissionalSaiu', message: 'Ana não atende mais este serviço. Escolha outro profissional.' })
    expect(n).toMatchObject({ professionalId: null, professionalChosen: false, avisoFluxo: 'Ana não atende mais este serviço. Escolha outro profissional.' })
    expect(blocosDe(n)).toMatchObject({ profissional: true, dia: false })
    expect(rodar(n, { type: 'profissional', id: 'bia' })).toMatchObject({ professionalId: 'bia', avisoFluxo: 'Ana não atende mais este serviço. Escolha outro profissional.' })
  })
})

test('novaChave tem o formato aceito pelo domínio', () => {
  expect(novaChave()).toMatch(/^[A-Za-z0-9_-]{1,80}$/)
})
