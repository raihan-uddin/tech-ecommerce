import { describe, expect, it } from "vitest";
import { orderAmounts } from "../src/order-amounts.ts";

// 2 units at 5,000 with 7.5% inside, ৳500 off, one unit back; delivery 60 and a fee of 76.
const vat = (total: number) => [{ rate: 7.5, total }];
const order = {
  items: [
    {
      quantity: 2,
      unit_price: 5000,
      original_total: 5000,
      total: 4750,
      adjustments: [{ amount: 500 }],
      detail: { return_received_quantity: 1 },
      tax_lines: vat(331.4),
    },
    {
      quantity: 1,
      unit_price: 76,
      original_total: 76,
      total: 76,
      metadata: { payment_fee: { code: "bkash", percent: 1.5 } },
      tax_lines: vat(5.3),
    },
  ],
  item_total: 4826,
  item_discount_total: 250,
  shipping_total: 60,
  shipping_methods: [{ tax_lines: vat(4.19) }],
  credit_line_total: 60,
  total: 4826,
};

describe("an order's amounts as the customer pays them (issue 2122)", () => {
  it("lines, discount, return, delivery, fee and adjustment add up; the VAT is inside", () => {
    const a = orderAmounts(order);
    expect(a.items.map((i) => [i.line, i.returned, i.remaining, i.ordered])).toEqual([
      [order.items[0], 1, 1, 10000],
    ]);
    expect(a).toMatchObject({
      subtotal: 10000,
      discount: 500,
      returned: 4750,
      delivery: 60,
      fee: { amount: 76, percent: 1.5 },
      adjustment: -60,
      total: 4826,
    });
    const sum = a.subtotal - a.discount - a.returned + a.delivery + a.fee!.amount + a.adjustment;
    expect(sum).toBe(a.total);
    expect(a.vat).toEqual([{ rate_pct: 7.5, amount: expect.closeTo(340.89, 6) }]);
  });

  it("no VAT without tax lines, with 0% lines, or when nothing is left to tax", () => {
    const one = (tax_lines?: { rate: number; total: number }[]) =>
      orderAmounts({
        items: [{ quantity: 1, original_total: 100, total: 100, tax_lines }],
        total: 100,
      });
    expect(one().vat).toEqual([]);
    expect(one([{ rate: 0, total: 0 }]).vat).toEqual([]);
    expect(one([{ rate: 7.5, total: 0 }]).vat).toEqual([]);
    expect(one()).toMatchObject({ subtotal: 100, discount: 0, fee: null, delivery: 0 });
  });
});
