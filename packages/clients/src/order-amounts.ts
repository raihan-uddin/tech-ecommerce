import { discountLines, type DiscountLine, type DiscountSource } from "./discount-lines.ts";
import { withoutPaymentFee } from "./payment-fee.ts";
import { returnedItems, type ReturnedLine } from "./returned-items.ts";

/**
 * The amounts of one order as its customer pays them (issue 2122): the invoice, the order emails
 * and both order pages show these, so they always agree. Every amount has its VAT in it, and
 * subtotal - discount - returned + delivery + fee + adjustment = total. The VAT comes last, as
 * information: it is already part of the total. Its rate is the one saved on the order, not
 * today's setting; an order without VAT has none.
 */

type TaxLine = { rate?: unknown; total?: unknown } | null;

export type AmountsLine = Omit<ReturnedLine, "subtotal"> & {
  metadata?: unknown;
  /** Before the discount, with VAT, on the units that remain. */
  original_total?: unknown;
  /** After the discount, with VAT. */
  total?: unknown;
  tax_lines?: readonly TaxLine[] | null;
};

export type AmountsOrder<T extends AmountsLine> = {
  items?: readonly T[] | null;
  /** After the discount, with VAT, the payment fee included. */
  item_total?: unknown;
  item_discount_total?: unknown;
  shipping_total?: unknown;
  shipping_methods?: readonly ({ tax_lines?: readonly TaxLine[] | null } | null)[] | null;
  credit_line_total?: unknown;
  promotions?: DiscountSource["promotions"];
  total: unknown;
};

export type OrderAmounts<T> = {
  /** The products as ordered (issue 2047), before the discount. */
  items: { line: T; returned: number; remaining: number; ordered: number }[];
  subtotal: number;
  /** What the promotions took off the items; a delivery discount is already in `delivery`. */
  discount: number;
  /** `discount` as the lines to show, in whole taka (issue 2045). */
  discounts: DiscountLine[];
  /** What the returned items took off the order; 0 without a return. */
  returned: number;
  delivery: number;
  /** The online-payment fee (issue 494), or null when the order has none. */
  fee: { amount: number; percent: number } | null;
  /** Taken off (below 0) or added to the total beyond the returned items; 0 without. */
  adjustment: number;
  /** The VAT inside the total, one entry per rate, highest first; empty without VAT. */
  vat: { rate_pct: number; amount: number }[];
  total: number;
};

const n = (v: unknown) => Number(v ?? 0);

function vatByRate(taxed: readonly ({ tax_lines?: readonly TaxLine[] | null } | null)[]) {
  const byRate = new Map<number, number>();
  for (const tax of taxed.flatMap((x) => x?.tax_lines ?? [])) {
    const rate = n(tax?.rate);
    if (rate > 0) byRate.set(rate, (byRate.get(rate) ?? 0) + n(tax?.total));
  }
  return [...byRate]
    .filter(([, amount]) => amount > 0)
    .sort(([a], [b]) => b - a)
    .map(([rate_pct, amount]) => ({ rate_pct, amount }));
}

export function orderAmounts<T extends AmountsLine>(order: AmountsOrder<T>): OrderAmounts<T> {
  const lines = order.items ?? [];
  const { items, fee, percent } = withoutPaymentFee(lines);
  const back = returnedItems(items.map((line) => ({ ...line, subtotal: line.original_total })));
  const total = n(order.total);
  const delivery = n(order.shipping_total);
  const discountNow = n(order.item_discount_total);
  const discount = discountNow + back.discount;
  const subtotal = n(order.item_total ?? total - delivery) - fee + discountNow + back.subtotal;
  const adjustment = 0 - n(order.credit_line_total);
  return {
    items: back.items.map((i, at) => ({ ...i, line: items[at]! })),
    subtotal,
    discount,
    discounts: discountLines({
      lines: items,
      promotions: order.promotions,
      discount,
      others: [subtotal, -back.total, delivery, fee, adjustment],
      total,
    }),
    returned: back.total,
    delivery,
    fee: fee > 0 ? { amount: fee, percent } : null,
    adjustment,
    vat: vatByRate([...lines, ...(order.shipping_methods ?? [])]),
    total,
  };
}
