import { boxVars, isPastMinute, minuteAtOffset, offHours, popoverPosition, selectionRange, slipColor, snapClick } from '@/ui/components/agenda/grid-math'

describe('minuteAtOffset', () => {
  test('o topo da coluna é o começo da janela e a base é o fim; a razão entre o clique e a altura dá o minuto', () => {
    expect(minuteAtOffset(0, 600, 480, 1080)).toBe(480)
    expect(minuteAtOffset(300, 600, 480, 1080)).toBe(780)
    expect(minuteAtOffset(600, 600, 480, 1080)).toBe(1080)
  })
  test('fora da coluna vale a ponta; altura zero não divide', () => {
    expect(minuteAtOffset(-40, 600, 480, 1080)).toBe(480)
    expect(minuteAtOffset(900, 600, 480, 1080)).toBe(1080)
    expect(minuteAtOffset(10, 0, 480, 1080)).toBe(480)
  })
})

describe('snapClick', () => {
  test('arredonda para baixo ao passo da conta: o clique vale a vaga em que caiu', () => {
    expect(snapClick(617, 30, 480, 1080)).toBe(600)
    expect(snapClick(630, 30, 480, 1080)).toBe(630)
    expect(snapClick(629.9, 30, 480, 1080)).toBe(600)
    expect(snapClick(617, 15, 480, 1080)).toBe(615)
    expect(snapClick(617, 60, 480, 1080)).toBe(600)
  })
  test('nunca sai da janela e sempre sobra um passo; passo inválido vale 30', () => {
    expect(snapClick(1080, 30, 480, 1080)).toBe(1050)
    expect(snapClick(480, 30, 480, 1080)).toBe(480)
    expect(snapClick(485, 0, 480, 1080)).toBe(480)
    expect(snapClick(500, -5, 480, 1080)).toBe(480)
  })
})

describe('selectionRange', () => {
  test('o arrasto vai do passo de baixo do menor ponto ao passo de cima do maior, em qualquer sentido', () => {
    expect(selectionRange(610, 695, 30, 480, 1080)).toEqual({ startMin: 600, endMin: 720 })
    expect(selectionRange(695, 610, 30, 480, 1080)).toEqual({ startMin: 600, endMin: 720 })
  })
  test('tem pelo menos um passo e fica dentro da janela', () => {
    expect(selectionRange(605, 606, 30, 480, 1080)).toEqual({ startMin: 600, endMin: 630 })
    expect(selectionRange(600, 600, 30, 480, 1080)).toEqual({ startMin: 600, endMin: 630 })
    expect(selectionRange(100, 5000, 30, 480, 1080)).toEqual({ startMin: 480, endMin: 1080 })
    expect(selectionRange(1075, 1079, 30, 480, 1080)).toEqual({ startMin: 1050, endMin: 1080 })
  })
})

describe('isPastMinute', () => {
  test('dia anterior já passou; hoje vale o minuto de agora; amanhã não passou', () => {
    expect(isPastMinute('2026-11-16', 1000, '2026-11-17', null)).toBe(true)
    expect(isPastMinute('2026-11-17', 600, '2026-11-17', 700)).toBe(true)
    expect(isPastMinute('2026-11-17', 700, '2026-11-17', 700)).toBe(false)
    expect(isPastMinute('2026-11-17', 600, '2026-11-17', null)).toBe(false)
    expect(isPastMinute('2026-11-18', 0, '2026-11-17', 1000)).toBe(false)
  })
})

describe('offHours', () => {
  test('o que fica fora do expediente, antes, entre e depois dos turnos', () => {
    expect(offHours([{ startMin: 540, endMin: 720 }, { startMin: 840, endMin: 1020 }], 480, 1080)).toEqual([
      { startMin: 480, endMin: 540 },
      { startMin: 720, endMin: 840 },
      { startMin: 1020, endMin: 1080 },
    ])
  })
  test('sem expediente é a janela toda; turno que passa da janela não deixa sobra; turnos fora de ordem e colados', () => {
    expect(offHours([], 480, 1080)).toEqual([{ startMin: 480, endMin: 1080 }])
    expect(offHours([{ startMin: 0, endMin: 1440 }], 480, 1080)).toEqual([])
    expect(offHours([{ startMin: 720, endMin: 1080 }, { startMin: 480, endMin: 720 }], 480, 1080)).toEqual([])
  })
})

describe('boxVars e slipColor', () => {
  test('a caixa vira variáveis para o CSS', () => {
    expect(boxVars({ id: 'a', topMin: 90, heightMin: 45, lane: 1, lanes: 2 })).toEqual({ '--m': '90', '--len': '45', '--lane': '1', '--lanes': '2' })
  })
  test('com um profissional a cor é a da situação; com vários, a do profissional (de 0 a 7, sem estourar)', () => {
    expect(slipColor('PENDING', 3, false)).toBe('var(--accent)')
    expect(slipColor('CONFIRMED', 3, false)).toBe('var(--brand)')
    expect(slipColor('COMPLETED', 3, false)).toBe('var(--success)')
    expect(slipColor('CANCELED', 3, false)).toBe('var(--ink-muted)')
    expect(slipColor('NO_SHOW', 3, false)).toBe('var(--ink-muted)')
    expect(slipColor('PENDING', 3, true)).toBe('var(--af-pc-3)')
    expect(slipColor('CONFIRMED', 9, true)).toBe('var(--af-pc-1)')
  })
})

describe('popoverPosition', () => {
  test('abre à direita e abaixo do clique quando cabe', () => {
    expect(popoverPosition({ x: 100, y: 100, width: 200, height: 100, vw: 1000, vh: 800 })).toEqual({ left: 108, top: 108, origin: 'top left' })
  })
  test('perto da borda abre para a esquerda e para cima, sem sair da tela', () => {
    expect(popoverPosition({ x: 950, y: 780, width: 200, height: 100, vw: 1000, vh: 800 })).toEqual({ left: 742, top: 672, origin: 'bottom right' })
    expect(popoverPosition({ x: 5, y: 790, width: 300, height: 100, vw: 200, vh: 800 })).toMatchObject({ left: 8 })
  })
})
