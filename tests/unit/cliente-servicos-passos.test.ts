import { iniciarFluxo, type FluxoEstado } from '@/app/app/[slug]/(area)/agendar/fluxo'
import { completo, passoValido, passosDe, proximoPasso } from '@/app/app/[slug]/(area)/servicos/passos'

const um = [{ id: 'thor', bookable: true }]
const dois = [...um, { id: 'rex', bookable: true }]
const fluxo = (i: Partial<Parameters<typeof iniciarFluxo>[0]> = {}): FluxoEstado => iniciarFluxo({ key: 'k', modo: 'novo', pets: um, ...i })

describe('passosDe', () => {
  test('com 2+ pets começa pelo pet; com um só (ou sem pets) o passo do pet não existe', () => {
    expect(passosDe(fluxo({ pets: dois }))).toEqual(['pet', 'servicos', 'profissional', 'horario', 'confirmar'])
    expect(passosDe(fluxo())).toEqual(['servicos', 'profissional', 'horario', 'confirmar'])
    expect(passosDe(fluxo({ pets: [] }))).toEqual(['servicos', 'profissional', 'horario', 'confirmar'])
  })

  test('só um profissional faz tudo: o passo dele some', () => {
    expect(passosDe(fluxo({ serviceIds: ['banho'], professionalId: 'ana', singleProfessional: true }))).toEqual(['servicos', 'horario', 'confirmar'])
  })
})

describe('passoValido e proximoPasso', () => {
  test('abre no primeiro passo ainda em aberto da pré-seleção', () => {
    expect(passoValido(fluxo({ pets: dois }), 'pet')).toBe('pet')
    expect(passoValido(fluxo(), 'pet')).toBe('servicos')
    expect(passoValido(fluxo({ serviceIds: ['banho'] }), 'pet')).toBe('profissional')
    expect(passoValido(fluxo({ serviceIds: ['banho'], professionalId: null }), 'pet')).toBe('horario')
  })

  test('não deixa ir além de um passo sem escolha: o horário perdido (tomado) volta ao horário', () => {
    const s = fluxo({ serviceIds: ['banho'], professionalId: 'ana' })
    expect(completo(s, 'horario')).toBe(false)
    expect(passoValido(s, 'confirmar')).toBe('horario')
    expect(passoValido({ ...s, startsAt: '2026-11-28T17:30:00.000Z' }, 'confirmar')).toBe('confirmar')
  })

  test('um passo que deixou de existir leva ao primeiro em aberto', () => {
    const s = fluxo({ serviceIds: ['banho'], professionalId: 'ana', singleProfessional: true })
    expect(passoValido(s, 'profissional')).toBe('horario')
  })

  test('serviços pedidos pelo endereço já valendo para o pet escolhido: o passo de serviços é pulado', () => {
    const s = { ...fluxo({ pets: dois, petId: 'rex' }), serviceIds: ['banho'], pedidosDoPet: 'rex' }
    expect(proximoPasso(s, 'pet')).toBe('profissional')
    expect(proximoPasso({ ...s, pedidosDoPet: null }, 'pet')).toBe('servicos')
    expect(proximoPasso(fluxo({ serviceIds: ['banho'] }), 'servicos')).toBe('profissional')
  })
})
