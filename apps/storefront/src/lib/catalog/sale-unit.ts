import { saleUnit } from "@technova/clients/sale-unit";

/**
 * How a variant is sold (issue 840): `sale_unit` as the backend's Store API sends it on every
 * product variant, cart line and order line, from the variant's "Sold by" setting in admin.
 */
export interface SaleUnitRecord {
  sold_by?: string | null;
  min?: number | null;
  step?: number | null;
}

/** What the pages show: the price is per metre, and the quantity starts at `min` in `step`s. */
export interface SaleRule {
  perMetre: boolean;
  min: number;
  step: number;
}

const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : 1);

/**
 * The rule of one variant. A response without `sale_unit` (cached before the backend sent it)
 * falls back to the product's imported `metadata.unit = "m"`: per metre from 1 m, as before.
 */
export function saleRule(
  unit: SaleUnitRecord | null | undefined,
  productMetadata?: Record<string, unknown> | null,
): SaleRule {
  if (unit?.sold_by === "metre") {
    return { perMetre: true, min: whole(unit.min), step: whole(unit.step) };
  }
  if (unit?.sold_by === "piece") return { perMetre: false, min: 1, step: 1 };
  return { perMetre: saleUnit(null, productMetadata).soldBy === "metre", min: 1, step: 1 };
}
