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
