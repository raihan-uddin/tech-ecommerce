// A client that sells another client's catalogue (`catalogueFrom`): no cost, no stock, own
// placeholder SKU prefix (owner decisions, 12 Dec 2026).
import { describe, expect, it } from "vitest";
import { buildSnapshot, withoutCostAndStock } from "../src/extract.ts";
import { mapSkuPrefix, mergeCatalogue, type MergeInputs } from "../src/merge.ts";
import { renderReport } from "../src/report.ts";
import { bigDifferences, validateCount } from "../src/stock.ts";
import { brands, categories, erpRow, placeholder, policy, research } from "./fixtures.ts";

const rows = [
  // Recognisable amounts: cost 87654, stock 4321.
  erpRow({ id: 1, sell_price: "98765.00", purchase_price: "87654.00", stock: "4321" }),
  erpRow({ id: 2, code: "PH-0002", model_name: "HIKVISION DS-2CD1023 CAMERA", stock: "10" }),
  erpRow({
    id: 3,
    code: "",
    model_name: "HIKVISION DS-2CD1043 CAMERA",
    sell_price: "0.00",
    purchase_price: null,
    stock: null,
  }),
  erpRow({ id: 4, code: "DS-2CE16D0T-EXLPF", stock: "0" }),
  // A real model code that happens to start like the placeholder prefix.
  erpRow({ id: 5, code: "PH-200X", stock: "2" }),
  erpRow({ id: 6, code: "PH-0006", model_name: "UTP CABLE CAT6", sell_price: "45.50", stock: "5" }),
];
const owner = buildSnapshot(rows, { database: "erp", placeholder, rawRows: null, now: new Date() });
const merge = (snapshot = owner, over: Partial<MergeInputs["policy"]> = {}) =>
  mergeCatalogue({
    products: snapshot.products,
    research: [research()],
    attributes: [],
    brands,
    categories,
    photos: [],
    policy: { ...policy, ...over },
  });

/** Every object key in a JSON value, at any depth. */
function keysOf(value: unknown): string[] {
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)]);
}

describe("shared catalogue: no cost, no stock", () => {
  const shared = withoutCostAndStock(owner);
  const merged = merge(shared, { skuPrefix: { "PH-": "ARX-" } });
  const file = JSON.stringify({ products: merged });

  it("the snapshot and the merged file hold no cost and no stock, by key or by value", () => {
    const named = (out: unknown) => keysOf(out).filter((k) => /cost|stock|margin/i.test(k));
    expect(named(shared)).toEqual(["withoutCostAndStock"]);
    expect(named(merged)).toEqual([]);
    for (const text of [JSON.stringify(shared), file])
      expect(text).not.toMatch(/87654|4321|missing_cost|stock_/);
    // The owner's own file does hold them: the checks above can fail.
    expect(named(merge()).length).toBeGreaterThan(0);
  });

  it("selling prices, call for price and sale units stay", () => {
    expect(merged.map((m) => [m.erp_id, m.prices.cash, m.call_for_price, m.metadata.unit])).toEqual(
      merge().map((m) => [m.erp_id, m.prices.cash, m.call_for_price, m.metadata.unit]),
    );
    expect(merged[0]!.prices).toEqual({ cash: 98765, card: null, cash_erp: 98765 });
    expect(merged[2]).toMatchObject({ status: "call_for_price", call_for_price: true });
    expect(merged[5]!.metadata).toMatchObject({ unit: "m", sell_by_length: true });
  });

  it("leaves the catalogue owner's snapshot as it was", () => {
    expect(owner.products[0]!.prices.cost).toBe(87654);
    expect(owner.products[0]!.stock).toEqual({ erp_raw: 4321, erp_clamped: 4321, trusted: false });
    expect(owner.source.withoutCostAndStock).toBeUndefined();
  });

  it("the report says so instead of counting", () => {
    const md = renderReport(shared, merged, categories, []);
    expect(md).toContain("| Cost price | not imported (shared catalogue) |");
    expect(md).toContain("the catalogue owner's stock is not passed on");
    expect(md).not.toContain("| Zero or negative |");
    expect(renderReport(owner, merge(), categories, [])).toContain("| Zero or negative | 1 |");
  });

  it("the stock count is not compared with an ERP stock that is not there", () => {
    const filled = [{ line: 2, sku: "ARX-0002", location: "showroom", quantity: "9" }];
    const result = validateCount(filled, merged, "showroom");
    expect(result.levels.find((l) => l.sku === "ARX-0002")).toMatchObject({ quantity: 9 });
    expect(bigDifferences(result, merged)).toEqual([]);
  });
});

describe("skuPrefix (import.json)", () => {
  it("placeholder SKUs take the shop's prefix; real model codes do not", () => {
    const skus = merge(owner, { skuPrefix: { "PH-": "ARX-" } }).map((m) => m.sku);
    expect(skus).toEqual([
      "DH-IPC-HFW1230S",
      "ARX-0002",
      "ARX-3",
      "DS-2CE16D0T-EXLPF",
      "PH-200X",
      "ARX-0006",
    ]);
    expect(new Set(skus).size).toBe(skus.length);
  });

  it("without the key nothing changes: the catalogue owner's output is the same", () => {
    expect(merge(owner, { skuPrefix: {} })).toEqual(merge());
    expect(merge().map((m) => m.sku)).toEqual([
      "DH-IPC-HFW1230S",
      "PH-0002",
      "PH-3",
      "DS-2CE16D0T-EXLPF",
      "PH-200X",
      "PH-0006",
    ]);
    expect(merge()[0]).toMatchObject({
      prices: { cost: 87654 },
      stock: { erp_raw: 4321, trusted: false },
    });
  });

  it("replaces a prefix only at the start, the first match only", () => {
    expect(mapSkuPrefix("TME-0353", { "TME-": "ARX-" })).toBe("ARX-0353");
    expect(mapSkuPrefix("X-TME-0353", { "TME-": "ARX-" })).toBe("X-TME-0353");
    expect(mapSkuPrefix("TME-0353")).toBe("TME-0353");
  });
});
