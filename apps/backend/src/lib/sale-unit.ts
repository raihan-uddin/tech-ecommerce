import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";

/**
 * How a variant is sold (issue 840): the shared rules from `@technova/clients/sale-unit`
 * (TypeScript ESM, required by a non-literal specifier like lib/settings/schemas.ts). The
 * storefront shows the same rules; the cart workflows below are the authority.
 */
export type SaleUnit = { soldBy: "piece" } | { soldBy: "metre"; min: number; step: number };
type Metadata = Record<string, unknown> | null | undefined;

const specifier: string = "@technova/clients/sale-unit";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require(specifier) as {
  METRE_LIMIT: number;
  saleUnit(variant: Metadata, product: Metadata): SaleUnit;
  quantityRule(unit: SaleUnit): { min: number; step: number };
  quantityProblem(unit: SaleUnit, quantity: number): "whole" | "min" | "step" | null;
};

export const { METRE_LIMIT, saleUnit, quantityRule } = pkg;

/** The refusal a shopper's client gets (400), or null when the quantity is allowed. */
export function saleQuantityError(unit: SaleUnit, quantity: number): string | null {
  const problem = pkg.quantityProblem(unit, quantity);
  if (!problem) return null;
  if (unit.soldBy === "piece") return "The quantity must be a whole number";
  return problem === "min"
    ? `This item is sold by the metre: the least is ${unit.min} m`
    : `This item is sold by the metre in steps of ${unit.step} m from ${unit.min} m`;
}

export type SaleLine = { variant_id?: string | null; quantity: unknown };

/**
 * Refuses (400) a cart line whose quantity breaks its variant's rule: a metre line below the
 * minimum or off the step, a piece line that is not a whole number. Lines without a variant
 * (custom items) are not ours to judge.
 */
export async function assertSaleQuantities(container: MedusaContainer, lines: SaleLine[]) {
  const ids = [...new Set(lines.map((l) => l.variant_id).filter((id): id is string => !!id))];
  if (!ids.length) return;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", "metadata", "product.metadata"],
    filters: { id: ids },
  });
  const units = new Map(
    (data as { id: string; metadata?: Metadata; product?: { metadata?: Metadata } | null }[]).map(
      (v) => [v.id, saleUnit(v.metadata, v.product?.metadata)],
    ),
  );
  for (const line of lines) {
    const unit = line.variant_id ? units.get(line.variant_id) : undefined;
    if (!unit) continue;
    const error = saleQuantityError(unit, Number(line.quantity));
    if (error) throw new MedusaError(MedusaError.Types.INVALID_DATA, error);
  }
}
