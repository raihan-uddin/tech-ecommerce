import { describe, expect, it } from "vitest";
import { returnedItems } from "../src/returned-items.ts";

describe("what came back on an order (issue 2047)", () => {
  it("nothing came back: the lines are as they are", () => {
    const line = { quantity: 3, unit_price: 100, subtotal: 300 };
    expect(returnedItems([line])).toEqual({
      items: [{ line, returned: 0, remaining: 3, ordered: 300 }],
      subtotal: 0,
      discount: 0,
      total: 0,
    });
  });

  it("adds what came back, received or written off, with its share of the discount", () => {
    const back = returnedItems([
      {
        quantity: 4,
        unit_price: 1000,
        subtotal: 1000, // Medusa: on the one unit that remains
        adjustments: [{ amount: 300 }, { amount: 100 }],
        detail: { return_received_quantity: 2, return_dismissed_quantity: 1 },
      },
      {
        quantity: 1,
        unit_price: 500,
        subtotal: 0,
        adjustments: [],
        detail: { return_received_quantity: 1 },
      },
      { quantity: 1, unit_price: 70, subtotal: 70 },
    ]);
    expect(back.items.map((i) => [i.returned, i.remaining, i.ordered])).toEqual([
      [3, 1, 4000],
      [1, 0, 500],
      [0, 1, 70],
    ]);
    expect([back.subtotal, back.discount, back.total]).toEqual([3500, 300, 3200]);
  });
});
