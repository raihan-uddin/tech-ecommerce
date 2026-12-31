/**
 * The discount lines of a cart, an order, an invoice and an email (issue 2045): first what
 * automatic promotions gave together ("Discount", no code), then what the typed coupon gave.
 * Medusa keeps what every promotion took off a product line under the promotion's code.
 *
 * Shops show whole taka and every amount is rounded on its own. An amount can have paisa (an
 * order from before issue 2046, a part return), so the discount takes the ৳1 or so that is left
 * over: the lines as shown always add up to the total as shown.
 */

export type DiscountLine = { code: string | null; amount: number };

export type DiscountSource = {
  lines: readonly {
    adjustments?: ({ code?: string | null; amount?: unknown } | null)[] | null;
  }[];
  promotions?: readonly ({ code?: string | null; is_automatic?: boolean | null } | null)[] | null;
  /** The whole discount on the products. */
  discount: number;
  /** Every other line above the total; below 0 for what is taken off. */
  others: readonly number[];
  total: number;
};

/** The code the shopper typed, if any: a discount without one came by itself. */
export const typedCoupon = (promotions: DiscountSource["promotions"]): string | null =>
  promotions?.find((p) => p?.code && !p.is_automatic)?.code ?? null;

/** As `formatPrice` shows it. */
const shown = (n: number) => Math.sign(n) * Math.round(Math.abs(n));

/** The coupon's part of the discount; the amounts per promotion can be before VAT, so a share. */
function couponPart({ lines, promotions, discount }: DiscountSource, code: string): number {
  let all = 0;
  let coupon = 0;
  for (const a of lines.flatMap((l) => l.adjustments ?? [])) {
    if (!a?.code) continue;
    const amount = Number(a.amount ?? 0);
    all += amount;
    if (a.code === code) coupon += amount;
  }
  if (all > 0) return (discount * coupon) / all;
  // No amounts per promotion: the coupon's only when nothing else can have given it.
  return promotions?.some((p) => p?.is_automatic) ? 0 : discount;
}

export function discountLines(source: DiscountSource): DiscountLine[] {
  const { promotions, discount, others, total } = source;
  if (!(discount > 0)) return [];
  const code = typedCoupon(promotions);
  const given = code ? couponPart(source, code) : 0;
  const needed = others.reduce((sum, o) => sum + shown(o), 0) - shown(total);
  // Half a taka per rounded amount; more than that is not rounding, and stays visible.
  const whole =
    Math.abs(needed - discount) <= (others.length + 1) / 2 ? Math.max(0, needed) : shown(discount);
  // Below half a taka the rest is rounding too, not a discount of its own.
  const coupon = discount - given < 0.5 ? whole : Math.min(whole, shown(given));
  return [
    { code: null, amount: whole - coupon },
    { code, amount: coupon },
  ].filter((l) => l.amount > 0);
}
