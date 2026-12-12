import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { visibleProductIds } from "../../../../../lib/flash-deal";
import { storePriceHistory } from "../../../../../lib/price-history";

/**
 * GET /store/products/:id/price-history → `{price_history: [{variant_id, points: [{at,
 * amount}]}]}` (issue 905): per variant, each change of the single-unit price in the last 180
 * days, oldest first, with the last change before that as the opening price. Only recorded
 * changes: a variant without history is left out. Empty when the product is not visible to the
 * publishable key. Storefront cache tag: `product:<handle>`.
 */
export async function GET(req: MedusaStoreRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const channels = req.publishable_key_context?.sales_channel_ids ?? [];
  if (!(await visibleProductIds(req.scope, [id], channels)).has(id)) {
    res.json({ price_history: [] });
    return;
  }
  const variants = await req.scope
    .resolve(Modules.PRODUCT)
    .listProductVariants({ product_id: [id] }, { select: ["id"], take: null });
  res.json({
    price_history: await storePriceHistory(
      req.scope,
      variants.map((v) => v.id),
    ),
  });
}
