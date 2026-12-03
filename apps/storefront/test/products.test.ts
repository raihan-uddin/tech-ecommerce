import { describe, expect, it } from "vitest";
import {
  featured,
  inStockFirst,
  stockState,
  toCardProduct,
  type ProductRecord,
} from "../src/lib/catalog/products.ts";

const base = (over: Partial<ProductRecord> = {}): ProductRecord => ({
  id: "p",
  handle: "dahua-ipc-1",
  title: "Dahua IPC 1",
  thumbnail: "https://media.shop.test/p.webp",
  created_at: "2026-11-01T00:00:00Z",
  metadata: {},
  variants: [
    {
      inventory_quantity: 10,
      manage_inventory: true,
      calculated_price: { calculated_amount: 1000, original_amount: 1000 },
    },
  ],
  ...over,
});

describe("stockState (launch states: in, low 1-3, out)", () => {
  it.each([
    [0, "out_of_stock"],
    [1, "low_stock"],
    [3, "low_stock"],
    [4, "in_stock"],
    [undefined, "in_stock"],
  ] as const)("%s units -> %s", (n, state) => expect(stockState(n)).toBe(state));
});

describe("toCardProduct", () => {
  it("maps price, stock, URL and key specs", () => {
    const p = toCardProduct(
      base({
        metadata: { key_specs: { Resolution: "4MP", Lens: "2.8 mm", IR: "30 m", PoE: "Yes" } },
      }),
    );
    expect(p).toMatchObject({
      path: "/dahua-ipc-1",
      price: 1000,
      stock: "in_stock",
      noindex: false,
    });
    // Shoppers never get an exact count; only a low count is kept (product owner, 3 Dec).
    expect(p.quantity).toBeUndefined();
    expect(p.specs).toEqual(["Resolution: 4MP", "Lens: 2.8 mm", "IR: 30 m"]);
    expect(p.compareAt).toBeUndefined();
  });

  it("prefers the backend's computed stock_state and low_stock_qty", () => {
    expect(toCardProduct(base({ stock_state: "low", low_stock_qty: 2 }))).toMatchObject({
      stock: "low_stock",
      quantity: 2,
    });
    const out = toCardProduct(base({ stock_state: "out" }));
    expect(out.stock).toBe("out_of_stock");
    expect(out.quantity).toBeUndefined();
    // stock_state wins over a (stale) inventory count.
    expect(toCardProduct(base({ stock_state: "in", low_stock_qty: 3 })).quantity).toBeUndefined();
  });

  it("fallback keeps only a low count", () => {
    const low = base();
    low.variants![0]!.inventory_quantity = 2;
    expect(toCardProduct(low)).toMatchObject({ stock: "low_stock", quantity: 2 });
  });

  it("price_info.call_for_price hides the price even when Medusa has one", () => {
    const v = [
      {
        inventory_quantity: 5,
        calculated_price: { calculated_amount: 900, original_amount: 1000 },
        price_info: { call_for_price: true },
      },
    ];
    const p = toCardProduct(base({ variants: v }));
    expect(p.price).toBeNull();
    expect(p.compareAt).toBeUndefined();
  });

  it("a variant without any price cannot show one either (null)", () => {
    expect(
      toCardProduct(base({ variants: [{ inventory_quantity: 5, calculated_price: null }] })).price,
    ).toBeNull();
  });

  it("keeps a former price only when it is higher", () => {
    const v = [
      {
        inventory_quantity: 5,
        calculated_price: { calculated_amount: 900, original_amount: 1000 },
      },
    ];
    expect(toCardProduct(base({ variants: v })).compareAt).toBe(1000);
  });

  it("needs_photo shows the placeholder (image null) and seo_noindex is carried", () => {
    const p = toCardProduct(base({ metadata: { needs_photo: true, seo_noindex: true } }));
    expect(p.image).toBeNull();
    expect(p.noindex).toBe(true);
  });

  it("untracked inventory never shows out of stock", () => {
    expect(
      toCardProduct(base({ variants: [{ manage_inventory: false, inventory_quantity: 0 }] })).stock,
    ).toBe("in_stock");
  });
});

describe("ordering", () => {
  const mk = (
    id: string,
    stock: "in_stock" | "low_stock" | "out_of_stock",
    createdAt: string,
    noindex = false,
    featured = false,
  ) => ({ ...toCardProduct(base({ id })), stock, createdAt, noindex, featured });

  it("puts out-of-stock last and keeps everything (never hidden)", () => {
    const list = [
      mk("a", "out_of_stock", "1"),
      mk("b", "in_stock", "2"),
      mk("c", "low_stock", "3"),
    ];
    expect(inStockFirst(list).map((p) => p.id)).toEqual(["b", "c", "a"]);
  });

  it("featured: admin-flagged first, then newest; indexable only; in stock first", () => {
    // list arrives newest first (order=-created_at)
    const list = [
      mk("noindex", "in_stock", "2026-04-01", true, true),
      mk("new-out", "out_of_stock", "2026-03-01"),
      mk("new-in", "in_stock", "2026-02-01"),
      mk("old-flagged", "in_stock", "2026-01-01", false, true),
    ];
    expect(featured(list, 10).map((p) => p.id)).toEqual(["old-flagged", "new-in", "new-out"]);
    // cut to 2 (flagged + newest), then in stock first
    expect(featured(list, 2).map((p) => p.id)).toEqual(["old-flagged", "new-out"]);
  });
});
