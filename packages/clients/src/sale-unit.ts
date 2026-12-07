/**
 * How a variant is sold (issue 840): by the metre (the price is per metre and the quantity is a
 * length, from a minimum upwards in steps) or as one piece (a box or coil is one piece). One set
 * of rules for both sides: the backend's cart hooks refuse with them and the storefront shows
 * them. Pure functions, no dependencies and no `import.meta`: the backend's Jest loads this file.
 *
 * Kept in Medusa `metadata`. Variant: `sold_by` ("metre" | "piece"), `metre_min`, `metre_step`
 * (whole metres). A variant without `sold_by` follows its product: `unit: "m"` (set by the
 * catalogue import) means per metre from 1 m in steps of 1 m.
 */
export type SoldBy = "metre" | "piece";
export type SaleUnit = { soldBy: "piece" } | { soldBy: "metre"; min: number; step: number };

/** The longest minimum or step staff can set, in metres. */
export const METRE_LIMIT = 999;

type Metadata = Record<string, unknown> | null | undefined;

const metres = (v: unknown): number =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= METRE_LIMIT ? v : 1;

export function saleUnit(variant: Metadata, product: Metadata): SaleUnit {
  if (variant?.sold_by === "piece") return { soldBy: "piece" };
  if (variant?.sold_by === "metre") {
    return { soldBy: "metre", min: metres(variant.metre_min), step: metres(variant.metre_step) };
  }
  return product?.unit === "m" ? { soldBy: "metre", min: 1, step: 1 } : { soldBy: "piece" };
}

/** The smallest quantity a cart line can have, and what one press of the stepper adds. */
export function quantityRule(unit: SaleUnit): { min: number; step: number } {
  return unit.soldBy === "metre" ? { min: unit.min, step: unit.step } : { min: 1, step: 1 };
}

export type QuantityProblem = "whole" | "min" | "step";

/**
 * Why a cart line cannot have this quantity, or null: a piece line is a whole number; a metre
 * line is at least the minimum and a whole number of steps above it (min 5, step 5: 5, 10, 15).
 */
export function quantityProblem(unit: SaleUnit, quantity: number): QuantityProblem | null {
  if (unit.soldBy === "piece") return Number.isInteger(quantity) && quantity >= 1 ? null : "whole";
  if (!(quantity >= unit.min)) return "min";
  return Number.isInteger((quantity - unit.min) / unit.step) ? null : "step";
}
