/**
 * How much of a discount the typed coupon gave (issue 2045). Medusa keeps what every promotion
 * took off a line under that promotion's code, so a coupon and an automatic promotion on one
 * cart or order are told apart. `discount` is the whole discount on `lines` as ordered; it is
 * divided by those amounts (a VAT rate can make the two differ). The rest is automatic.
 */
export function couponPart(
  lines: readonly {
    adjustments?: ({ code?: string | null; amount?: unknown } | null)[] | null;
  }[],
  code: string | null | undefined,
  discount: number,
): number {
  let all = 0;
  let coupon = 0;
  for (const a of lines.flatMap((l) => l.adjustments ?? [])) {
    const amount = Number(a?.amount ?? 0);
    all += amount;
    if (code && a?.code === code) coupon += amount;
  }
  return all > 0 ? (discount * coupon) / all : 0;
}

/**
 * The discount lines in whole taka: what automatic promotions gave ("Discount") and what the
 * coupon gave. `sum` is what they stand in: every other line that counts (minus for what is taken
 * off) and the total. An order placed before discounts were whole taka (issue 2046) can have
 * paisa: each line is rounded on its own, so the discount takes the ৳1 or ৳2 that is left over.
 */
export function discountLines(
  discount: number,
  couponDiscount: number,
  sum?: { others: readonly number[]; total: number },
): { automatic: number; coupon: number } {
  if (!(discount > 0)) return { automatic: 0, coupon: 0 };
  let whole = Math.round(discount);
  if (sum) {
    const needed = sum.others.reduce((n, o) => n + Math.round(o), 0) - Math.round(sum.total);
    // More than rounding: not ours to explain away.
    if (needed > 0 && Math.abs(needed - whole) <= 2) whole = needed;
  }
  // Below half a taka the rest is rounding, not a discount of its own.
  if (discount - couponDiscount < 0.5) return { automatic: 0, coupon: whole };
  const coupon = Math.min(whole, Math.round(couponDiscount));
  return { automatic: whole - coupon, coupon };
}
