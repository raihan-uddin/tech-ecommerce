import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { METRE_LIMIT } from "../../../../../lib/sale-unit";
import {
  saleUnitView,
  updateVariantSaleUnitWorkflow,
} from "../../../../../workflows/catalogue/update-variant-sale-unit";

type Metadata = Record<string, unknown> | null;

/**
 * GET /admin/variants/:id/sale-unit (`catalogue.view`, issue 840): how the variant is sold:
 * `sold_by` (metre | piece), `metre_min` and `metre_step` in whole metres. `set_on_variant` is
 * false while the variant still follows its product (`unit: "m"` from the catalogue import).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", "metadata", "product.metadata"],
    filters: { id: req.params.id! },
  });
  const variant = data[0] as
    { metadata?: Metadata; product?: { metadata?: Metadata } | null } | undefined;
  if (!variant) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Variant not found");
  res.json({
    sale_unit: saleUnitView(variant.metadata ?? null, variant.product?.metadata ?? null),
  });
}

const metres = z.number().int().min(1).max(METRE_LIMIT);

export const SetSaleUnitBody = z
  .object({ sold_by: z.enum(["metre", "piece"]), metre_min: metres, metre_step: metres })
  .strict();

/**
 * POST /admin/variants/:id/sale-unit {sold_by, metre_min, metre_step} (`catalogue.edit` and
 * `prices.edit`): live at once: the cart hooks refuse by it, and the search index and storefront
 * pages follow the variant update. Audited as `variant.sale_unit.update`. Answers like GET.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetSaleUnitBody>>,
  res: MedusaResponse,
) {
  await updateVariantSaleUnitWorkflow(req.scope).run({
    input: { variant_id: req.params.id!, ...req.validatedBody, actor: auditActor(req) },
  });
  return GET(req, res);
}
