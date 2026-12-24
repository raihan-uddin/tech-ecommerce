import { describe, expect, it } from "vitest";
import {
  categoryRow,
  featured,
  featuredPool,
  inLocale,
  featuredSubtitle,
  inStockFirst,
  productStock,
  toCardProduct,
  type ProductRecord,
} from "../src/lib/catalog/products.ts";

// Store API shape after #712: stock_state (+ low_stock_qty when low), never inventory_quantity.
const base = (over: Partial<ProductRecord> = {}): ProductRecord => ({
  id: "p",
  handle: "dahua-ipc-1",
  title: "Dahua IPC 1",
  thumbnail: "https://media.shop.test/p.webp",
  created_at: "2026-11-01T00:00:00Z",
  metadata: {},
  stock_state: "in",
  variants: [{ id: "v1", calculated_price: { calculated_amount: 1000, original_amount: 1000 } }],
  ...over,
});

describe("productStock (stock_state in|low|out from the backend)", () => {
  it.each([
    [{ stock_state: "in" }, { stock: "in_stock" }],
    [
      { stock_state: "low", low_stock_qty: 2 },
      { stock: "low_stock", quantity: 2 },
    ],
    [{ stock_state: "low" }, { stock: "low_stock" }],
    [{ stock_state: "out" }, { stock: "out_of_stock" }],
    // A count is shown only when low, even if one is sent.
    [{ stock_state: "in", low_stock_qty: 3 }, { stock: "in_stock" }],
    // No state (the backend's stock lookup failed): unknown, not out of stock.
    [{}, { stock: null }],
    [{ stock_state: null }, { stock: null }],
  ] as const)("%o -> %o", (input, expected) => expect(productStock(input)).toEqual(expected));
});

describe("toCardProduct", () => {
  it("maps price, stock, URL and key specs; no inventory_quantity needed", () => {
    const p = toCardProduct(
      base({
        metadata: { key_specs: { Resolution: "4MP", Lens: "2.8 mm", IR: "30 m", PoE: "Yes" } },
      }),
    );
    expect(p).toMatchObject({
      path: "/dahua-ipc-1",
      price: 1000,
      stock: "in_stock",
      variantId: "v1",
      noindex: false,
      perMetre: false,
    });
    // Shoppers never get an exact count; only a low count is kept (product owner, 3 Dec).
    expect(p.quantity).toBeUndefined();
    expect(p.specs).toEqual(["Resolution: 4MP", "Lens: 2.8 mm", "IR: 30 m"]);
    expect(p.compareAt).toBeUndefined();
  });

  it("low and out come from stock_state", () => {
    expect(toCardProduct(base({ stock_state: "low", low_stock_qty: 2 }))).toMatchObject({
      stock: "low_stock",
      quantity: 2,
    });
    expect(toCardProduct(base({ stock_state: "out" })).stock).toBe("out_of_stock");
  });

  it("price_info.call_for_price hides the price even when Medusa has one", () => {
    const v = [
      {
        calculated_price: { calculated_amount: 900, original_amount: 1000 },
        price_info: { call_for_price: true },
      },
    ];
    const p = toCardProduct(base({ variants: v }));
    expect(p.price).toBeNull();
    expect(p.compareAt).toBeUndefined();
  });

  it("a variant without any price cannot show one either (null)", () => {
    expect(toCardProduct(base({ variants: [{ calculated_price: null }] })).price).toBeNull();
  });

  it("keeps a former price only when it is higher", () => {
    const v = [{ calculated_price: { calculated_amount: 900, original_amount: 1000 } }];
    expect(toCardProduct(base({ variants: v })).compareAt).toBe(1000);
  });

  it("sold by the metre: the product page reads this same card field (metadata.unit = m)", () => {
    const metre = base({ metadata: { unit: "m", sell_by_length: true } });
    expect(toCardProduct(metre).perMetre).toBe(true);
    // The unit decides, as on the product page: the flag alone changes nothing.
    expect(toCardProduct(base({ metadata: { sell_by_length: true } })).perMetre).toBe(false);
  });

  it("sold by the metre per variant: the card follows the variant whose price it shows (issue 840)", () => {
    const priced = (amount: number) => ({
      calculated_price: { calculated_amount: amount, original_amount: amount },
    });
    const metre = { id: "v_m", ...priced(25), sale_unit: { sold_by: "metre", min: 5, step: 5 } };
    const coil = { id: "v_c", ...priced(6500), sale_unit: { sold_by: "piece", min: 1, step: 1 } };
    expect(toCardProduct(base({ variants: [coil, metre] }))).toMatchObject({
      price: 25,
      perMetre: true,
      minQuantity: 5,
      quantityStep: 5,
      hasOptions: true,
    });
    // A shop that sells only coils: one piece, even if the import marked the product per metre.
    const onlyCoil = toCardProduct(base({ variants: [coil], metadata: { unit: "m" } }));
    expect(onlyCoil.perMetre).toBe(false);
    expect(onlyCoil).not.toHaveProperty("minQuantity");
    // From 1 m in steps of 1 m: nothing extra on the card, as before.
    const plain = toCardProduct(
      base({ variants: [{ ...metre, sale_unit: { sold_by: "metre", min: 1, step: 1 } }] }),
    );
    expect(plain.perMetre).toBe(true);
    expect(plain).not.toHaveProperty("minQuantity");
    expect(plain).not.toHaveProperty("quantityStep");
  });

  it("a discontinued model is flagged, so its card offers no Notify me (issue 1015)", () => {
    const p = toCardProduct(base({ metadata: { manufacturer_discontinued: true } }));
    expect(p.discontinued).toBe(true);
    expect(toCardProduct(base({})).discontinued).toBeUndefined();
  });

  it("needs_photo shows the placeholder (image null) and seo_noindex is carried", () => {
    const p = toCardProduct(base({ metadata: { needs_photo: true, seo_noindex: true } }));
    expect(p.image).toBeNull();
    expect(p.noindex).toBe(true);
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

  it("home tabs: a category row is in stock first", () => {
    const list = [
      mk("noindex", "in_stock", "2026-04-01", true),
      mk("new-out", "out_of_stock", "2026-03-01"),
      mk("new-low", "low_stock", "2026-02-01"),
      mk("old-in", "in_stock", "2026-01-01"),
    ];
    expect(categoryRow(list, 10).map((p) => p.id)).toEqual(["new-low", "old-in", "new-out"]);
    expect(categoryRow(list, 2).map((p) => p.id)).toEqual(["new-low", "old-in"]);
  });

  it("an old product flagged in admin leads the row, ahead of the newest (issue 1118)", () => {
    // The newest products the home page loads: the old flagged one is not among them.
    const newest = Array.from({ length: 12 }, (_, i) =>
      mk(`new-${i}`, "in_stock", `2026-06-${String(28 - i).padStart(2, "0")}`),
    );
    const old = mk("old-flagged", "in_stock", "2024-01-01", false, true);
    const recent = mk("new-3", "in_stock", "2026-06-25", false, true);
    expect(featured(newest, 10).map((p) => p.id)).not.toContain("old-flagged");
    // Flagged first (newest first among them), then the newest; a product in both is shown once.
    const row = featured(featuredPool([recent, old], newest), 10).map((p) => p.id);
    expect(row.slice(0, 3)).toEqual(["new-3", "old-flagged", "new-0"]);
    expect(row).toHaveLength(10);
    expect(new Set(row).size).toBe(10);
    // Nothing flagged: the newest, as before.
    expect(featuredPool([], newest)).toEqual(newest);
  });

  it("featured subtitle only when staff flagged a product in the row (issue 881)", () => {
    const plain = mk("a", "in_stock", "2026-01-01");
    const flagged = mk("b", "in_stock", "2026-01-01", false, true);
    expect(featuredSubtitle([plain], "Preset", "Fallback")).toBeUndefined();
    expect(featuredSubtitle([plain, flagged], "Preset", "Fallback")).toBe("Preset");
    expect(featuredSubtitle([flagged], undefined, "Fallback")).toBe("Fallback");
  });
});

describe("one-tap Add never guesses a variant (issue 873)", () => {
  it("one variant: the card can add it", () => {
    const card = toCardProduct(base());
    expect(card.variantId).toBe("v1");
    expect(card.hasOptions).toBeUndefined();
  });

  it("two variants: no variantId, and the card says it has options", () => {
    const card = toCardProduct(
      base({
        variants: [
          { id: "v1", calculated_price: { calculated_amount: 1000, original_amount: 1000 } },
          { id: "v2", calculated_price: { calculated_amount: 1200, original_amount: 1200 } },
        ],
      }),
    );
    expect(card.variantId).toBeUndefined();
    expect(card.hasOptions).toBe(true);
  });
});

describe("inLocale: the name on /bn search results (issue 1714)", () => {
  const card = toCardProduct(base({ title: "Camera", metadata: { title_bn: "ক্যামেরা" } }));

  it("Bangla on /bn, with the English name kept for analytics", () => {
    expect(inLocale(card, "bn")).toEqual({ ...card, title: "ক্যামেরা", titleEn: "Camera" });
  });

  it("the card as it is on English pages, and without a Bangla name", () => {
    expect(inLocale(card, "en")).toBe(card);
    for (const metadata of [{}, { title_bn: "" }, null]) {
      const plain = toCardProduct(base({ title: "Camera", metadata }));
      expect(plain).not.toHaveProperty("titleBn");
      expect(inLocale(plain, "bn")).toBe(plain);
    }
  });
});
