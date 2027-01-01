import type { HttpTypes } from "@medusajs/types";
import { describe, expect, it } from "vitest";
import {
  freeDeliveryProgress,
  isFreeDelivery,
  cartStockIssues,
  type ShortLine,
  toCartView,
  lineUnits,
} from "../src/lib/cart-view.ts";

const line = (over: Partial<HttpTypes.StoreCartLineItem>) =>
  ({
    id: "li_1",
    title: "Default",
    variant_id: "variant_1",
    product_id: "prod_1",
    product_title: "Dahua IPC2101 IP Camera",
    variant_title: "Default",
    product_handle: "dahua-ipc2101",
    thumbnail: "https://media.example.com/a.webp",
    unit_price: 2350,
    quantity: 2,
    total: 4700,
    ...over,
  }) as HttpTypes.StoreCartLineItem;

describe("isFreeDelivery (issue 964)", () => {
  it("is false when the shop has no threshold", () => {
    expect(isFreeDelivery(10000, undefined)).toBe(false);
    expect(isFreeDelivery(10000, null)).toBe(false);
    expect(isFreeDelivery(10000, 0)).toBe(false);
    expect(isFreeDelivery(10000, -500)).toBe(false);
  });

  it("is true from the threshold up", () => {
    expect(isFreeDelivery(4999, 5000)).toBe(false);
    expect(isFreeDelivery(5000, 5000)).toBe(true);
    expect(isFreeDelivery(8500, 5000)).toBe(true);
  });
});

describe("freeDeliveryProgress (issue 1028)", () => {
  it("returns null when the shop has no positive threshold", () => {
    expect(freeDeliveryProgress(3200, undefined)).toBeNull();
    expect(freeDeliveryProgress(3200, null)).toBeNull();
    expect(freeDeliveryProgress(3200, 0)).toBeNull();
    expect(freeDeliveryProgress(3200, -500)).toBeNull();
  });

  it("computes remaining taka and capped percentage below the threshold", () => {
    expect(freeDeliveryProgress(0, 5000)).toEqual({
      threshold: 5000,
      unlocked: false,
      remaining: 5000,
      percent: 0,
    });
    expect(freeDeliveryProgress(3200, 5000)).toEqual({
      threshold: 5000,
      unlocked: false,
      remaining: 1800,
      percent: 64,
    });
    // Still below the threshold: bar stays under 100% even when rounding would hit 100.
    expect(freeDeliveryProgress(4999, 5000)).toEqual({
      threshold: 5000,
      unlocked: false,
      remaining: 1,
      percent: 99,
    });
  });

  it("returns unlocked with 0 remaining and 100% fill at or above the threshold", () => {
    expect(freeDeliveryProgress(5000, 5000)).toEqual({
      threshold: 5000,
      unlocked: true,
      remaining: 0,
      percent: 100,
    });
    expect(freeDeliveryProgress(8500, 5000)).toEqual({
      threshold: 5000,
      unlocked: true,
      remaining: 0,
      percent: 100,
    });
  });
});

describe("cartStockIssues: the backend's short lines, for the cart page (issue 1775)", () => {
  const issue = (short: Partial<ShortLine>, unit: object = {}) =>
    cartStockIssues([{ id: "a", ...unit }, { id: "b" }], [{ id: "a", state: "short", ...short }]);

  it("no short line, or one that is not in the cart any more: no issue", () => {
    expect(cartStockIssues([{ id: "a" }], []).size).toBe(0);
    expect(cartStockIssues([{ id: "a" }], [{ id: "gone", state: "out" }]).size).toBe(0);
  });

  it("only the named line, with the count, what it can go down to, and what shares the stock", () => {
    const issues = issue({ left: 3, max: 1, shared: "package" });
    expect([...issues]).toEqual([["a", { kind: "short", left: 3, max: 1, shared: "package" }]]);
    expect(issue({ state: "out" }).get("a")).toEqual({ kind: "out" });
  });

  it("no `max` when the line has to be removed, no count when the backend gives none", () => {
    expect(issue({ left: 3, max: 0, shared: "cart" }).get("a")).toEqual({
      kind: "short",
      left: 3,
      shared: "cart",
    });
    expect(issue({}).get("a")).toEqual({ kind: "short" });
  });

  it("a line sold by the metre goes down to a length that can be ordered", () => {
    const metres = { minQuantity: 5, quantityStep: 5 };
    expect(issue({ left: 13, max: 13 }, metres).get("a")).toMatchObject({ max: 10 });
    expect(issue({ left: 4, max: 4 }, metres).get("a")).toEqual({ kind: "short", left: 4 });
  });
});

describe("toCartView: lines sold by the metre (issue 840)", () => {
  const unit = (sale_unit: unknown) => line({ sale_unit } as Partial<HttpTypes.StoreCartLineItem>);
  const view = toCartView({
    id: "cart_1",
    items: [
      unit({ sold_by: "metre", min: 5, step: 5 }),
      unit({ sold_by: "metre", min: 1, step: 1 }),
      unit({ sold_by: "piece", min: 1, step: 1 }),
      line({}),
    ],
  } as HttpTypes.StoreCart);

  it("a metre line carries its unit, minimum and step; a piece line nothing", () => {
    expect(view.items[0]).toMatchObject({ perMetre: true, minQuantity: 5, quantityStep: 5 });
    expect(view.items[1]).toMatchObject({ perMetre: true });
    for (const i of [1, 2, 3]) {
      expect(view.items[i]).not.toHaveProperty("minQuantity");
      expect(view.items[i]).not.toHaveProperty("quantityStep");
    }
    expect(view.items[2]).not.toHaveProperty("perMetre");
    expect(view.items[3]).not.toHaveProperty("perMetre");
  });
});

describe("toCartView", () => {
  it("maps lines, counts units and reads Medusa's totals", () => {
    const view = toCartView({
      id: "cart_1",
      items: [line({}), line({ id: "li_2", unit_price: 900, quantity: 1, total: 900 })],
      item_total: 5600,
      shipping_total: 60,
      total: 5660,
      shipping_methods: [{ id: "sm_1" }],
    } as HttpTypes.StoreCart);
    expect(view).toEqual({
      id: "cart_1",
      count: 3,
      subtotal: 5600,
      discount: 0,
      discounts: [],
      shipping: 60,
      total: 5660,
      items: [
        {
          id: "li_1",
          variantId: "variant_1",
          productId: "prod_1",
          title: "Dahua IPC2101 IP Camera",
          handle: "dahua-ipc2101",
          thumbnail: "https://media.example.com/a.webp",
          unitPrice: 2350,
          quantity: 2,
          total: 4700,
        },
        expect.objectContaining({ id: "li_2", quantity: 1, total: 900 }),
      ],
    });
  });

  it("no delivery fee before a method is chosen; a real variant name is kept", () => {
    const view = toCartView({
      id: "cart_2",
      items: [line({ variant_title: "4 mm · white", thumbnail: null as unknown as string })],
      item_total: 4700,
      shipping_total: 0,
      total: 4700,
      shipping_methods: [],
    } as unknown as HttpTypes.StoreCart);
    expect(view.shipping).toBeNull();
    expect(view.items[0]).toMatchObject({ variantTitle: "4 mm · white" });
    expect(view.items[0]).not.toHaveProperty("thumbnail");
  });

  it("the online-payment fee line is no line, no unit and not in the subtotal or total (issue 494)", () => {
    const fee = line({
      id: "li_fee",
      title: "Payment fee",
      variant_id: null,
      product_id: null,
      product_title: null,
      unit_price: 102,
      quantity: 1,
      total: 102,
      metadata: { payment_fee: { code: "bkash", percent: 2 } },
    } as unknown as Partial<HttpTypes.StoreCartLineItem>);
    const view = toCartView({
      id: "cart_3",
      items: [line({}), fee],
      item_total: 4802,
      shipping_total: 60,
      total: 4862,
      shipping_methods: [{ id: "sm_1" }],
    } as unknown as HttpTypes.StoreCart);
    expect(view.items.map((i) => i.id)).toEqual(["li_1"]);
    expect(view.count).toBe(2);
    expect(view.subtotal).toBe(4700);
    expect(view.total).toBe(4760);
  });

  it("a coupon: the code, what it took off, and the subtotal after it (issue 912)", () => {
    const view = toCartView({
      id: "cart_4",
      items: [line({ original_total: 4700, total: 4230 })],
      item_total: 4230,
      item_discount_total: 470,
      discount_total: 470,
      total: 4230,
      shipping_methods: [],
      promotions: [
        { id: "p_auto", code: "AUTO5", is_automatic: true },
        { id: "p_1", code: "SAVE10", is_automatic: false },
      ],
    } as unknown as HttpTypes.StoreCart);
    expect(view).toMatchObject({ subtotal: 4230, discount: 470, coupon: "SAVE10", total: 4230 });
    // The line shows its price before the coupon; the discount is a line of the summary.
    expect(view.items[0]!.total).toBe(4700);
    // An automatic promotion is a discount, not a coupon the shopper can remove.
    const auto = toCartView({
      id: "cart_5",
      items: [line({ total: 4465 })],
      item_total: 4465,
      item_discount_total: 235,
      total: 4465,
      promotions: [{ id: "p_auto", code: "AUTO5", is_automatic: true }],
    } as unknown as HttpTypes.StoreCart);
    expect(auto.discount).toBe(235);
    expect(auto).not.toHaveProperty("coupon");
    expect(auto.discounts).toEqual([{ code: null, amount: 235 }]);
  });

  it("an automatic discount and a coupon each have their own line (issue 2045)", () => {
    const view = toCartView({
      id: "cart_6",
      items: [
        line({
          original_total: 4700,
          total: 3730,
          adjustments: [
            { code: "AUTO5", amount: 470 },
            { code: "SAVE500", amount: 500 },
          ],
        } as unknown as Partial<HttpTypes.StoreCartLineItem>),
      ],
      item_total: 3730,
      item_discount_total: 970,
      total: 3730,
      promotions: [
        { id: "p_auto", code: "AUTO5", is_automatic: true },
        { id: "p_1", code: "SAVE500", is_automatic: false },
      ],
    } as unknown as HttpTypes.StoreCart);
    expect(view.discounts).toEqual([
      { code: null, amount: 470 },
      { code: "SAVE500", amount: 500 },
    ]);
  });

  it("paisa on a cart: the lines as shown add up to its total (issue 2046)", () => {
    const view = toCartView({
      id: "cart_7",
      items: [line({ original_total: 500, total: 437.5 })],
      item_total: 437.5,
      item_discount_total: 62.5,
      total: 437.5,
      promotions: [{ id: "p_1", code: "EIGHTH", is_automatic: false }],
    } as unknown as HttpTypes.StoreCart);
    // ৳500 - ৳62 = ৳438
    expect(view.discounts).toEqual([{ code: "EIGHTH", amount: 62 }]);
  });

  it("an empty cart", () => {
    expect(toCartView({ id: "c", items: [] } as unknown as HttpTypes.StoreCart)).toMatchObject({
      count: 0,
      subtotal: 0,
      total: 0,
      items: [],
    });
  });
});

describe("lineUnits (issue 1379)", () => {
  it("a length counts as one item, a part counts its quantity", () => {
    expect(lineUnits({ quantity: 100, perMetre: true })).toBe(1);
    expect(lineUnits({ quantity: 100, pkg: { role: "cable" } as never })).toBe(1);
    expect(lineUnits({ quantity: 20, pkg: { role: "conduit" } as never })).toBe(1);
    expect(lineUnits({ quantity: 4, pkg: { role: "camera" } as never })).toBe(4);
    expect(lineUnits({ quantity: 3 })).toBe(3);
  });
});
