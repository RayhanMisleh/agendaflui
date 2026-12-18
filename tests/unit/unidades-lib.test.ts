import { expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { entradaDaUnidade, moverNaLista } from '@/app/_lib/unidades'

test('moverNaLista sobe e desce sem sair da lista', () => {
  expect(moverNaLista('a,b,c', 'b', 'up')).toEqual(['b', 'a', 'c'])
  expect(moverNaLista('a,b,c', 'b', 'down')).toEqual(['a', 'c', 'b'])
  expect(moverNaLista('a,b,c', 'a', 'up')).toEqual(['a', 'b', 'c'])
  expect(moverNaLista('a,b,c', 'c', 'down')).toEqual(['a', 'b', 'c'])
  expect(moverNaLista('a,b', 'x', 'up')).toEqual(['a', 'b'])
})

test('entradaDaUnidade lê os campos com prefixo', () => {
  expect(entradaDaUnidade({ u_1_name: 'Batel', u_1_city: 'Curitiba' }, 'u_1_')).toMatchObject({ name: 'Batel', city: 'Curitiba', phone: '' })
})
