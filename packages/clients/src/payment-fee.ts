/**
 * The customer's online-payment fee (issue 494, owner 8 Dec 2026). Shared by the backend (which
 * charges it), the storefront (which shows it) and the e2e mock, so all three use one formula.
 *
 * - Percent per online method in Admin → Payments; 0 = no fee. Cash on delivery and pay at
 *   showroom never carry one.
 * - Base: the whole amount otherwise charged (items + delivery), worked out before the fee, so
 *   free delivery and each method's min/max never depend on it.
 * - Fee = ceil(base × percent / 100), in whole taka.
 *
 * On a cart or order the fee is one line item without a variant, marked by
 * `metadata.payment_fee`. Only the backend writes that line; every list of products, counts
 * and totals of "items" leaves it out (`withoutPaymentFee`).
 */

/** The fee in whole taka for `base` taka at `percent` (0–10, up to 2 decimals). */
export function paymentFee(base: number, percent: number): number {
  if (!Number.isFinite(base) || !Number.isFinite(percent) || base <= 0 || percent <= 0) return 0;
  // Integers only: paisa × hundredths of a percent, so 0.1 + 0.2 style errors cannot round up
  // a whole taka. 1e6 = 100 (paisa per taka) × 100 (hundredths) × 100 (percent).
  const scaled = Math.round(base * 100) * Math.round(percent * 100);
  return Math.ceil(scaled / 1_000_000);
}

/** What the fee line carries in `metadata.payment_fee`. */
export type PaymentFeeMeta = { code: string; percent: number };

/** The fee facts of a line, or null when it is an ordinary product line. */
export function paymentFeeOf(
  line: { metadata?: unknown } | null | undefined,
): PaymentFeeMeta | null {
  const meta = line?.metadata as { payment_fee?: unknown } | null | undefined;
  const fee = meta?.payment_fee as { code?: unknown; percent?: unknown } | null | undefined;
  if (!fee || typeof fee !== "object") return null;
  return {
    code: typeof fee.code === "string" ? fee.code : "",
    percent: typeof fee.percent === "number" ? fee.percent : 0,
  };
}

export const isPaymentFeeLine = (line: { metadata?: unknown } | null | undefined) =>
  paymentFeeOf(line) !== null;

type Line = { metadata?: unknown; total?: unknown; unit_price?: unknown; quantity?: unknown };

const lineTotal = (l: Line) => {
  const total = Number(l.total);
  return Number.isFinite(total) ? total : Number(l.unit_price ?? 0) * Number(l.quantity ?? 1);
};

/**
 * A cart's or order's lines split into the products and the payment fee: `items` without the
 * fee line, `fee` its amount (0 when none) and `percent` the rate it was charged at.
 */
export function withoutPaymentFee<T extends Line>(
  lines: readonly T[] | null | undefined,
): { items: T[]; fee: number; percent: number } {
  const items: T[] = [];
  let fee = 0;
  let percent = 0;
  for (const l of lines ?? []) {
    const meta = paymentFeeOf(l);
    if (!meta) {
      items.push(l);
      continue;
    }
    fee += lineTotal(l);
    percent = meta.percent;
  }
  return { items, fee, percent };
}
