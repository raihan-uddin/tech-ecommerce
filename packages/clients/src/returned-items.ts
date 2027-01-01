import { lineDiscounts, type DiscountedLine } from "./discount-lines.ts";

/**
 * What came back on an order (issue 2047). After a return Medusa keeps a line's `quantity` as
 * ordered, but works `subtotal`, `total` and `discount_total` out on the units that remain. The
 * invoice, the order emails and the customer's order page show the lines as ordered, and what
 * came back as one amount before the total, so every line adds up.
 */

export type ReturnedLine = DiscountedLine & {
  /** As ordered, like `adjustments`: what promotions took off the whole line. */
  quantity: unknown;
  unit_price?: unknown;
  /** Before the discount, on the units that remain. */
  subtotal?: unknown;
  detail?: { return_received_quantity?: unknown; return_dismissed_quantity?: unknown } | null;
};

const n = (v: unknown) => Number(v ?? 0);

/**
 * Per line the units the shop has received back (also the ones it did not put back in stock:
 * Medusa gives credit for both) and its amount as ordered, before the discount. `subtotal` and
 * `discount` are what to add to the order's own two amounts; `total` is what the returned units
 * took off the order.
 */
export function returnedItems<T extends ReturnedLine>(
  lines: readonly T[],
): {
  items: { line: T; returned: number; remaining: number; ordered: number }[];
  subtotal: number;
  discount: number;
  total: number;
} {
  let subtotal = 0;
  let discount = 0;
  const items = lines.map((line) => {
    const quantity = n(line.quantity);
    const returned =
      n(line.detail?.return_received_quantity) + n(line.detail?.return_dismissed_quantity);
    const remaining = quantity - returned;
    const now = n(line.subtotal ?? n(line.unit_price) * remaining);
    if (returned <= 0) return { line, returned: 0, remaining: quantity, ordered: now };
    const ordered = remaining > 0 ? (now / remaining) * quantity : n(line.unit_price) * quantity;
    const off = lineDiscounts(line).reduce((sum, a) => sum + a.amount, 0);
    subtotal += ordered - now;
    discount += (off * returned) / quantity;
    return { line, returned, remaining, ordered };
  });
  return { items, subtotal, discount, total: subtotal - discount };
}
