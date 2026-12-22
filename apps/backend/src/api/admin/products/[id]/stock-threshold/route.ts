import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { updateProductStockThresholdWorkflow } from "../../../../../workflows/product/update-stock-threshold";

/** Whole units, like the shop's level (1 to 1000); null goes back to the shop's level. */
export const StockThresholdBody = z
  .object({ in_stock_min: z.number().int().min(1).max(1000).nullable() })
  .strict();

/**
 * POST /admin/products/:id/stock-threshold {in_stock_min} (`stock.edit`, issue 817): the product's
 * own "low stock" level, overriding Settings → Stock for this product only. Audited as
 * `product.stock_threshold.update`; the product's stock state, search entry and page follow.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof StockThresholdBody>>,
  res: MedusaResponse,
) {
  const { result } = await updateProductStockThresholdWorkflow(req.scope).run({
    input: {
      product_id: req.params.id!,
      in_stock_min: req.validatedBody.in_stock_min,
      actor: auditActor(req),
    },
  });
  res.json({ in_stock_min: result });
}
