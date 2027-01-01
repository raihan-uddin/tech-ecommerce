import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api-state.ts";
import {
  cellKey,
  cellOf,
  pageStockPath,
  readPageStock,
  stockChanges,
  stockFailure,
  stockRequest,
  type PageStock,
} from "../src/lib/prices-stock.ts";
import type { StockAnswer, StockLocation, StockRow } from "../src/lib/stock.ts";

// Issue 2319: the stock columns of Catalogue → Prices.
const A: StockLocation = { id: "sloc_a", name: "Agargaon", sells: true, editable: true };
const B: StockLocation = { id: "sloc_b", name: "Uttara", sells: true, editable: false };
const row = (variant: string, over: Partial<StockRow> = {}): StockRow => ({
  variant_id: variant,
  product_id: `prod_${variant}`,
  inventory_item_id: `iitem_${variant}`,
  levels: { [A.id]: { stocked: 5, reserved: 1 }, [B.id]: { stocked: 2, reserved: 0 } },
  status: "in",
  ...over,
});
const stock = (...rows: StockRow[]): PageStock => ({
  locations: [A, B],
  rows: new Map(rows.map((r) => [r.variant_id, r])),
});

describe("cellOf", () => {
  it("editable only where the API says so, with a stock item and a level there", () => {
    expect(cellOf(row("v1"), A)).toEqual({ kind: "edit", stocked: 5, reserved: 1 });
    expect(cellOf(row("v1"), B)).toEqual({ kind: "read", stocked: 2, reserved: 0 });
    expect(cellOf(row("v1", { levels: {} }), A).kind).toBe("none");
  });

  it("a kit is read-only, and a variant without a row is not counted", () => {
    expect(cellOf(row("v1", { inventory_item_id: null }), A)).toEqual({
      kind: "kit",
      stocked: 5,
      reserved: 1,
    });
    expect(cellOf(undefined, A).kind).toBe("untracked");
  });
});

describe("stockChanges", () => {
  const s = stock(row("v1"), row("v2", { inventory_item_id: null }));

  it("a changed number goes with the number seen; one back at it is no change", () => {
    const drafts = {
      [cellKey("v1", A.id)]: { text: "7", seen: 5 },
      [cellKey("v2", A.id)]: { text: "9", seen: 5 }, // a kit: never sent
      [cellKey("v1", B.id)]: { text: "3", seen: 2 }, // not editable here: never sent
    };
    expect(stockChanges(["v1", "v2"], s, drafts)).toEqual({
      valid: [
        {
          key: cellKey("v1", A.id),
          variantId: "v1",
          itemId: "iitem_v1",
          locationId: A.id,
          quantity: 7,
          seen: 5,
        },
      ],
      invalid: [],
    });
    expect(
      stockChanges(["v1"], s, { [cellKey("v1", A.id)]: { text: "5", seen: 5 } }).valid,
    ).toEqual([]);
  });

  it("the number typed again after someone else changed it is still a change", () => {
    // Seen 3, now 5 on the screen: saving 5 over the 3 seen would be refused, so it is sent.
    const out = stockChanges(["v1"], s, { [cellKey("v1", A.id)]: { text: "5", seen: 3 } });
    expect(out.valid).toHaveLength(1);
  });

  it("the number seen typed again is no change, whatever the table shows now", () => {
    const out = stockChanges(["v1"], s, { [cellKey("v1", A.id)]: { text: "4", seen: 4 } });
    expect(out).toEqual({ valid: [], invalid: [] });
  });

  it("numbers the API does not take need a fix", () => {
    for (const text of ["", "-1", "2.5", "abc", "1000001"]) {
      expect(stockChanges(["v1"], s, { [cellKey("v1", A.id)]: { text, seen: 5 } }).invalid).toEqual(
        [cellKey("v1", A.id)],
      );
    }
  });

  it("nothing before the stock is read", () => {
    expect(stockChanges(["v1"], undefined, { x: { text: "1", seen: 0 } })).toEqual({
      valid: [],
      invalid: [],
    });
  });
});

describe("saving a cell", () => {
  it("uses the Stock card's route, with the number seen", () => {
    expect(
      stockRequest({
        key: "k",
        variantId: "v1",
        itemId: "iitem_1",
        locationId: "sloc_a",
        quantity: 7,
        seen: 5,
      }),
    ).toEqual({
      path: "/admin/inventory-items/iitem_1/location-levels/sloc_a",
      body: { stocked_quantity: 7, expected_quantity: 5 },
    });
  });

  it("a 409 is a change by someone else, or the stock lock when the number is as seen", () => {
    const conflict = new ApiError(409);
    expect(stockFailure(conflict, 5, 8)).toBe("changed");
    expect(stockFailure(conflict, 5, 5)).toBe("busy");
    expect(stockFailure(conflict, 5, undefined)).toBe("unclear");
    expect(stockFailure(new ApiError(403), 5, 5)).toBe("forbidden");
    expect(stockFailure(new Error("offline"), 5, 5)).toBe("error");
  });
});

describe("readPageStock", () => {
  it("asks for the page's products and reads every page of the answer", async () => {
    const asked: string[] = [];
    const all = Array.from({ length: 130 }, (_, i) => row(`v${i}`));
    const out = await readPageStock(["prod_1", "prod_2"], async (path) => {
      asked.push(path);
      const offset = Number(new URL(path, "http://x").searchParams.get("offset"));
      const answer: StockAnswer = {
        locations: [A],
        rows: all.slice(offset, offset + 100),
        count: all.length,
        offset,
        limit: 100,
        product_status: "in",
      };
      return answer;
    });
    expect(asked).toEqual([
      pageStockPath(["prod_1", "prod_2"], 0),
      pageStockPath(["prod_1", "prod_2"], 100),
    ]);
    expect(asked[0]).toBe("/admin/stock-by-location?product_ids=prod_1,prod_2&limit=100&offset=0");
    expect(out.rows.size).toBe(130);
    expect(out.locations).toEqual([A]);
  });
});
