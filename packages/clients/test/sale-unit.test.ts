import { describe, expect, it } from "vitest";
import { quantityProblem, quantityRule, saleUnit } from "../src/sale-unit.ts";

describe("saleUnit (issue 840)", () => {
  it("the variant's own setting wins", () => {
    expect(saleUnit({ sold_by: "metre", metre_min: 5, metre_step: 2 }, null)).toEqual({
      soldBy: "metre",
      min: 5,
      step: 2,
    });
    // A coil of a cable the import marked per metre is still one piece.
    expect(saleUnit({ sold_by: "piece" }, { unit: "m", sell_by_length: true })).toEqual({
      soldBy: "piece",
    });
  });

  it("a variant without a setting follows the product: unit m is per metre from 1 m", () => {
    const imported = { unit: "m", sell_by_length: true };
    expect(saleUnit(null, imported)).toEqual({ soldBy: "metre", min: 1, step: 1 });
    expect(saleUnit({ colour: "grey" }, imported)).toEqual({ soldBy: "metre", min: 1, step: 1 });
    expect(saleUnit(null, { sell_by_length: true })).toEqual({ soldBy: "piece" });
    expect(saleUnit(undefined, undefined)).toEqual({ soldBy: "piece" });
  });

  it("an unreadable minimum or step is 1", () => {
    expect(saleUnit({ sold_by: "metre", metre_min: 0, metre_step: "5" }, null)).toEqual({
      soldBy: "metre",
      min: 1,
      step: 1,
    });
    expect(saleUnit({ sold_by: "metre", metre_min: 2.5, metre_step: 1000 }, null)).toEqual({
      soldBy: "metre",
      min: 1,
      step: 1,
    });
  });
});

describe("quantityProblem", () => {
  const piece = { soldBy: "piece" } as const;
  const metre = { soldBy: "metre", min: 5, step: 5 } as const;

  it("a piece line is a whole number", () => {
    expect(quantityProblem(piece, 1)).toBeNull();
    expect(quantityProblem(piece, 12)).toBeNull();
    expect(quantityProblem(piece, 1.5)).toBe("whole");
    expect(quantityProblem(piece, 0)).toBe("whole");
  });

  it("a metre line is at least the minimum and on the step", () => {
    expect(quantityProblem(metre, 5)).toBeNull();
    expect(quantityProblem(metre, 20)).toBeNull();
    expect(quantityProblem(metre, 4)).toBe("min");
    expect(quantityProblem(metre, 7)).toBe("step");
    expect(quantityProblem(metre, 5.5)).toBe("step");
    expect(quantityProblem(metre, Number.NaN)).toBe("min");
    // The steps count from the minimum: min 10, step 3 allows 10, 13, 16.
    expect(quantityProblem({ soldBy: "metre", min: 10, step: 3 }, 13)).toBeNull();
    expect(quantityProblem({ soldBy: "metre", min: 10, step: 3 }, 12)).toBe("step");
  });

  it("quantityRule: what the stepper starts at and adds", () => {
    expect(quantityRule(piece)).toEqual({ min: 1, step: 1 });
    expect(quantityRule(metre)).toEqual({ min: 5, step: 5 });
  });
});
