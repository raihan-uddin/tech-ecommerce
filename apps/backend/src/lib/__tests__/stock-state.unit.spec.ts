import type { MedusaContainer } from "@medusajs/framework/types";
import { DEFAULT_IN_STOCK_MIN, inStockMin, stockOf } from "../stock-state";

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
