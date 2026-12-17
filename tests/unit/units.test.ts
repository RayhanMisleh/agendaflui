import { idempotencyRequestHash } from '@/server/domain/scheduling/appointments'
import { unitAddressLabel } from '@/server/domain/units/units'

describe('unitAddressLabel', () => {
  test('junta só as partes preenchidas', () => {
    expect(unitAddressLabel({ addressLine: 'Rua A, 1', city: 'Curitiba', state: 'PR', postalCode: '80420090' })).toBe('Rua A, 1, Curitiba - PR, 80420-090')
    expect(unitAddressLabel({ addressLine: '', city: 'Curitiba', state: '', postalCode: '' })).toBe('Curitiba')
    expect(unitAddressLabel({ addressLine: '', city: '', state: '', postalCode: '' })).toBe('')
  })
})

describe('idempotencyRequestHash com unidade', () => {
  const base = { serviceIds: ['b', 'a'], startsAt: new Date('2026-11-16T13:00:00Z'), professionalId: null }
  test('sem unidade a impressão não muda; com unidade ela muda e distingue unidades', () => {
    expect(idempotencyRequestHash({ ...base, unitId: null })).toBe(idempotencyRequestHash(base))
    const u1 = idempotencyRequestHash({ ...base, unitId: 'u1' })
    expect(u1).not.toBe(idempotencyRequestHash(base))
    expect(u1).not.toBe(idempotencyRequestHash({ ...base, unitId: 'u2' }))
  })
})
