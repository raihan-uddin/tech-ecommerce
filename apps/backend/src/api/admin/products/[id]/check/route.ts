import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { flagProduct } from "../../../../../lib/product-check-store";
import type { FlagInput } from "../../../../../lib/product-checks";

/**
 * POST /admin/products/:id/check (`catalogue.edit_content` or `catalogue.edit`; `draft: true`
 * needs `catalogue.edit`): flag a product for a data check. Body (see `FlagBody`): `reasons`
 * (product_unclear | unit_unclear | no_price | duplicate | other), `note` (at most 500 characters),
 * `draft` (also set the product to draft). Audited as `product.check.flag`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const check = await flagProduct(
    req.scope,
    req.params.id!,
    req.validatedBody as FlagInput,
    auditActor(req),
  );
  res.json({ check });
}
