import type { MedusaContainer } from "@medusajs/framework/types";
import {
  DEFAULT_IN_STOCK_MIN,
  getStockState,
  inStockMin,
  outOfStockListing,
  productInStockMin,
  stockOf,
} from "../stock-state";

describe("stock state boundaries (#314)", () => {
  it("default threshold 4: 0 out, 1 and 3 low with the count, 4 in", () => {
    expect(DEFAULT_IN_STOCK_MIN).toBe(4);
    expect(stockOf(0)).toEqual({ stock_state: "out" });
    expect(stockOf(1)).toEqual({ stock_state: "low", low_stock_qty: 1 });
    expect(stockOf(3)).toEqual({ stock_state: "low", low_stock_qty: 3 });
    expect(stockOf(4)).toEqual({ stock_state: "in" });
  });

  it("never a negative count; untracked stock is always in", () => {
    expect(stockOf(-2)).toEqual({ stock_state: "out" });
    expect(stockOf(null)).toEqual({ stock_state: "in" });
  });

  it("follows the shop's threshold; 1 means nothing is ever low", () => {
    expect(stockOf(9, 10)).toEqual({ stock_state: "low", low_stock_qty: 9 });
    expect(stockOf(10, 10)).toEqual({ stock_state: "in" });
    expect(stockOf(1, 1)).toEqual({ stock_state: "in" });
    expect(stockOf(0, 1)).toEqual({ stock_state: "out" });
  });

  it("reads in_stock_min from shop settings, default when unset or invalid", async () => {
    const container = (value: unknown) =>
      ({
        hasRegistration: () => true,
        resolve: () => ({ getSetting: async () => value }),
      }) as unknown as MedusaContainer;
    expect(await inStockMin(container({ in_stock_min: 7 }))).toBe(7);
    expect(await inStockMin(container(null))).toBe(4);
    expect(await inStockMin(container({ in_stock_min: 0 }))).toBe(4);
  });
});

describe("a product's own low-stock level and the listing order (issue 817)", () => {
  it("reads metadata.in_stock_min: a whole number from 1 to 1000, else none", () => {
    expect(productInStockMin({ in_stock_min: 6 })).toBe(6);
    for (const v of [0, 1001, 2.5, "6", "", null]) {
      expect(productInStockMin({ in_stock_min: v })).toBeNull();
    }
    expect(productInStockMin(null)).toBeNull();
  });

  it("the product's level wins over the shop's, per product", async () => {
    const level = (qty: number) => ({
      required_quantity: 1,
      inventory: { location_levels: [{ stocked_quantity: qty, reserved_quantity: 0 }] },
    });
    const rows = [
      // 5 units: low against its own level 10, in stock against the shop's 4.
      {
        id: "v1",
        product_id: "p1",
        product: { metadata: { in_stock_min: 10 } },
        inventory_items: [level(5)],
      },
      { id: "v2", product_id: "p2", product: { metadata: {} }, inventory_items: [level(5)] },
    ];
    const container = {
      hasRegistration: () => true,
      resolve: (key: string) =>
        key === "query"
          ? { graph: async () => ({ data: rows }) }
          : { getSetting: async () => ({ in_stock_min: 4 }) },
    } as unknown as MedusaContainer;
    const s = await getStockState(container, ["p1", "p2"]);
    expect(s.p1).toMatchObject({ stock_state: "low", low_stock_qty: 5 });
    expect(s.p1!.variants.v1).toEqual({ stock_state: "low", low_stock_qty: 5 });
    expect(s.p2).toMatchObject({ stock_state: "in" });
  });

  it("listing order: last unless the shop chose natural or hide", async () => {
    const container = (value: unknown) =>
      ({
        hasRegistration: () => true,
        resolve: () => ({ getSetting: async () => value }),
      }) as unknown as MedusaContainer;
    expect(await outOfStockListing(container(null))).toBe("last");
    expect(await outOfStockListing(container({ in_stock_min: 4 }))).toBe("last");
    expect(await outOfStockListing(container({ out_of_stock_listing: "natural" }))).toBe("natural");
    expect(await outOfStockListing(container({ out_of_stock_listing: "hide" }))).toBe("hide");
    expect(await outOfStockListing(container({ out_of_stock_listing: "odd" }))).toBe("last");
  });
});
