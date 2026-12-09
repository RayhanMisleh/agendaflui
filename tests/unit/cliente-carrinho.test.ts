import { cartCookieValue, parseCartCookie as lerCookie } from '@/app/app/[slug]/(area)/loja/_lib/carrinho'

const A = '0b6e66aa-0000-4000-8000-00000000000a'
const B = '0b6e66aa-0000-4000-8000-00000000000b'
const uuid = (n: number): string => `0b6e66aa-0000-4000-8000-${String(n).padStart(12, '0')}`
const MARIA = '1c2d3e4f-0000-4000-8000-00000000000a'
const JOAO = '1c2d3e4f-0000-4000-8000-00000000000b'
/** O cookie de Maria com a lista dada como está (sem passar pelo `cartCookieValue`, que já normaliza). */
const deMaria = (linhas: unknown): string => JSON.stringify({ dono: (JSON.parse(cartCookieValue(MARIA, [])) as { dono: string }).dono, linhas })
const parseCartCookie = (raw: string | undefined): ReturnType<typeof lerCookie> => lerCookie(raw, MARIA)

describe('parseCartCookie', () => {
  test('sem cookie ou com JSON quebrado: carrinho vazio', () => {
    expect(parseCartCookie(undefined)).toEqual([])
    expect(parseCartCookie('')).toEqual([])
    expect(parseCartCookie('{quebrado')).toEqual([])
    expect(parseCartCookie('{"productId":"x"}')).toEqual([])
    expect(parseCartCookie('"texto"')).toEqual([])
    expect(parseCartCookie(deMaria('x'))).toEqual([])
  })

  test('o carrinho é de quem o encheu: de outro cliente ou sem dono (lista solta) vale como vazio', () => {
    const linhas = [{ productId: A, quantity: 2 }]
    expect(lerCookie(cartCookieValue(MARIA, linhas), MARIA)).toEqual(linhas)
    expect(lerCookie(cartCookieValue(MARIA, linhas), JOAO)).toEqual([])
    expect(lerCookie(JSON.stringify(linhas), MARIA)).toEqual([])
    expect(lerCookie(JSON.stringify({ linhas }), MARIA)).toEqual([])
    expect(cartCookieValue(MARIA, linhas)).not.toContain(MARIA)
  })

  test('lê as linhas válidas', () => {
    expect(parseCartCookie(deMaria([{ productId: A, quantity: 2 }, { productId: B, quantity: 1 }]))).toEqual([
      { productId: A, quantity: 2 },
      { productId: B, quantity: 1 },
    ])
  })

  test('linhas repetidas somam, em minúsculas e até 99', () => {
    const r = parseCartCookie(deMaria([{ productId: A.toUpperCase(), quantity: 2 }, { productId: A, quantity: 3 }, { productId: B, quantity: 98 }, { productId: B, quantity: 5 }]))
    expect(r).toEqual([
      { productId: A, quantity: 5 },
      { productId: B, quantity: 99 },
    ])
  })

  test('25 linhas viram 20', () => {
    const lista = Array.from({ length: 25 }, (_, i) => ({ productId: uuid(i + 1), quantity: 1 }))
    const r = parseCartCookie(deMaria(lista))
    expect(r).toHaveLength(20)
    expect(r[19]?.productId).toBe(uuid(20))
  })

  test('quantidade 0, negativa, quebrada ou em texto sai; id que não é uuid sai', () => {
    const r = parseCartCookie(
      deMaria([
        { productId: A, quantity: 0 },
        { productId: A, quantity: -1 },
        { productId: A, quantity: 1.5 },
        { productId: A, quantity: '2' },
        { productId: 'nao-e-uuid', quantity: 1 },
        { quantity: 1 },
        null,
        7,
        { productId: B, quantity: 4 },
      ]),
    )
    expect(r).toEqual([{ productId: B, quantity: 4 }])
  })
})
