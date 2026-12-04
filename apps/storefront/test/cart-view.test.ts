import type { HttpTypes } from "@medusajs/types";
import { describe, expect, it } from "vitest";
import {
  freeDeliveryProgress,
  isFreeDelivery,
  lineStockIssue,
  toCartView,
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

describe("isFreeDelivery", () => {
  it("returns false when free_over is unset or non-positive", () => {
    expect(isFreeDelivery(10000, undefined)).toBe(false);
    expect(isFreeDelivery(10000, null)).toBe(false);
    expect(isFreeDelivery(10000, 0)).toBe(false);
    expect(isFreeDelivery(10000, -500)).toBe(false);
  });

  it("compares subtotal against a positive free_over setting", () => {
    expect(isFreeDelivery(4999, 5000)).toBe(false);
    expect(isFreeDelivery(5000, 5000)).toBe(true);
    expect(isFreeDelivery(8500, 5000)).toBe(true);
  });
});

describe("freeDeliveryProgress", () => {
  it("returns null when free_over is unset or non-positive", () => {
    expect(freeDeliveryProgress(3200, undefined)).toBeNull();
    expect(freeDeliveryProgress(3200, 0)).toBeNull();
    expect(freeDeliveryProgress(3200, -100)).toBeNull();
  });

  it("computes remaining amount and progress percentage", () => {
    expect(freeDeliveryProgress(3200, 5000)).toEqual({
      unlocked: false,
      remaining: 1800,
      percent: 64,
    });
    expect(freeDeliveryProgress(5550, 5000)).toEqual({
      unlocked: true,
      remaining: 0,
      percent: 100,
    });
  });
});

describe("lineStockIssue (cart after a failed checkout, issue 800)", () => {
  it("out of stock blocks the line", () => {
    expect(lineStockIssue(1, { stock_state: "out" })).toEqual({ kind: "out" });
  });

  it("low stock blocks only a quantity above what is left", () => {
    expect(lineStockIssue(3, { stock_state: "low", low_stock_qty: 2 })).toEqual({
      kind: "short",
      left: 2,
    });
    expect(lineStockIssue(2, { stock_state: "low", low_stock_qty: 2 })).toBeNull();
  });

  it("in stock, or unknown stock, is no issue", () => {
    expect(lineStockIssue(9, { stock_state: "in" })).toBeNull();
    expect(lineStockIssue(9, {})).toBeNull();
    expect(lineStockIssue(9, undefined)).toBeNull();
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

  it("an empty cart", () => {
    expect(toCartView({ id: "c", items: [] } as unknown as HttpTypes.StoreCart)).toMatchObject({
      count: 0,
      subtotal: 0,
      total: 0,
      items: [],
    });
  });
});
