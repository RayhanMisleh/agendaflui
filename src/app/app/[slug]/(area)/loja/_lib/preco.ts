/** Percentual de desconto da promoção (inteiro, de 1 a 99), ou null sem promoção. */
export function descontoDe(p: { priceCents: number; finalPriceCents: number; promoPriceCents: number | null }): number | null {
  if (p.promoPriceCents === null || p.priceCents <= 0) return null
  const pct = Math.round((1 - p.finalPriceCents / p.priceCents) * 100)
  return pct >= 1 && pct <= 99 ? pct : null
}
