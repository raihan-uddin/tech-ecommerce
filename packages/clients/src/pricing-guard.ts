/**
 * Margin guard (#753, #1079): a price is "too low" when it is below cost plus the shop's minimum
 * margin (`pricing.min_margin_pct`). One formula for the price warnings, the promotion check (#352)
 * and the Package Builder (#2167). Margin is (price − cost) / price, as in the margin figure
 * of the pricing widget, so the lowest allowed price is cost / (1 − pct/100). Integer
 * arithmetic only, to avoid rounding noise at the boundary.
 */
export function belowMinMargin(
  price: number | null | undefined,
  cost: number | null | undefined,
  minMarginPct: number | null | undefined,
): boolean {
  if (typeof price !== "number" || typeof cost !== "number" || price <= 0 || cost <= 0)
    return false;
  const pct = typeof minMarginPct === "number" && minMarginPct > 0 ? minMarginPct : 0;
  // price < cost / (1 − pct/100)  <=>  price × (100 − pct) < cost × 100
  return price * (100 - pct) < cost * 100;
}

/** Lowest whole-taka price that meets the guard (rounded up). */
export function lowestAllowedPrice(cost: number, minMarginPct: number | null | undefined): number {
  const pct = typeof minMarginPct === "number" && minMarginPct > 0 ? minMarginPct : 0;
  return Math.ceil((cost * 100) / (100 - pct));
}
