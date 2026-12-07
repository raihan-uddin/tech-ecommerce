import { describe, expect, it } from "vitest";
import { saleRule } from "../src/lib/catalog/sale-unit.ts";

describe("saleRule (issue 840)", () => {
  it("reads the backend's sale_unit", () => {
    expect(saleRule({ sold_by: "metre", min: 5, step: 2 })).toEqual({
      perMetre: true,
      min: 5,
      step: 2,
    });
    expect(saleRule({ sold_by: "piece", min: 1, step: 1 })).toEqual({
      perMetre: false,
      min: 1,
      step: 1,
    });
  });

  it("the variant's unit wins over the product's imported one", () => {
    expect(saleRule({ sold_by: "piece" }, { unit: "m" }).perMetre).toBe(false);
  });

  it("no sale_unit (a response cached before the backend sent it): the imported unit, from 1 m", () => {
    expect(saleRule(undefined, { unit: "m", sell_by_length: true })).toEqual({
      perMetre: true,
      min: 1,
      step: 1,
    });
    expect(saleRule(null, { sell_by_length: true }).perMetre).toBe(false);
    expect(saleRule(undefined).perMetre).toBe(false);
  });

  it("an unreadable minimum or step is 1", () => {
    expect(saleRule({ sold_by: "metre", min: 0, step: 2.5 })).toEqual({
      perMetre: true,
      min: 1,
      step: 1,
    });
  });
});
