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

type Adjustment = {
  code?: string | null;
  promotion_id?: string | null;
  amount?: unknown;
  is_tax_inclusive?: boolean | null;
} | null;
type Promotion = { id?: string; code?: string | null; is_automatic?: boolean | null } | null;

export type DiscountedLine = {
  adjustments?: readonly Adjustment[] | null;
  tax_lines?: readonly ({ rate?: unknown } | null)[] | null;
};

export type DiscountSource = {
  lines: readonly DiscountedLine[];
  promotions?: readonly Promotion[] | null;
  /** The whole discount on the products. */
  discount: number;
  /** Every other line above the total; below 0 for what is taken off. */
  others: readonly number[];
  total: number;
};

const typed = (promotions: DiscountSource["promotions"]) =>
  promotions?.find((p) => p?.code && !p.is_automatic);

/** The code the shopper typed, if any: a discount without one came by itself. */
export const typedCoupon = (promotions: DiscountSource["promotions"]): string | null =>
  typed(promotions)?.code ?? null;

/**
 * What each promotion took off a line, as the customer sees it. Medusa keeps an amount with its VAT
 * (`is_tax_inclusive`, a fixed coupon can be) or without it (a percentage always is).
 */
export function lineDiscounts({ adjustments, tax_lines }: DiscountedLine) {
  const rate = (tax_lines ?? []).reduce((sum, t) => sum + Number(t?.rate ?? 0), 0);
  return (adjustments ?? []).map((a) => ({
    code: a?.code,
    promotion_id: a?.promotion_id,
    amount: Number(a?.amount ?? 0) * (a?.is_tax_inclusive ? 1 : 1 + rate / 100),
  }));
}

/** As `formatPrice` shows it. */
const shown = (n: number) => Math.sign(n) * Math.round(Math.abs(n));

/** The coupon's part of the discount. Found by its promotion: a code can be renamed later. */
function couponPart({ lines, promotions, discount }: DiscountSource): number {
  const coupon = typed(promotions);
  if (!coupon) return 0;
  const given = lines.flatMap(lineDiscounts);
  const sum = (of: typeof given) => of.reduce((n, a) => n + a.amount, 0);
  const all = sum(given);
  // No amounts per promotion: the coupon's only when nothing else can have given it.
  if (!(all > 0)) return promotions?.length === 1 ? discount : 0;
  const own = given.filter((a) =>
    a.promotion_id && coupon.id ? a.promotion_id === coupon.id : a.code === coupon.code,
  );
  return (discount * sum(own)) / all;
}

export function discountLines(source: DiscountSource): DiscountLine[] {
  const { promotions, discount, others, total } = source;
  if (!(discount > 0)) return [];
  const given = couponPart(source);
  const needed = others.reduce((sum, o) => sum + shown(o), 0) - shown(total);
  // Half a taka per rounded amount; more than that is not rounding, and stays visible.
  const whole =
    Math.abs(needed - discount) <= (others.length + 1) / 2 ? Math.max(0, needed) : shown(discount);
  // Below half a taka the rest is rounding too, not a discount of its own.
  const coupon = discount - given < 0.5 ? whole : Math.min(whole, shown(given));
  return [
    { code: null, amount: whole - coupon },
    { code: typedCoupon(promotions), amount: coupon },
  ].filter((l) => l.amount > 0);
}
