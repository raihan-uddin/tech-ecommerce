import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http";
import { visibleProductIds } from "../../../../../lib/flash-deal";
import { quantityPricesEnabled, storeQuantityPrices } from "../../../../../lib/quantity-prices";

/**
 * GET /store/products/:id/quantity-prices → `{quantity_prices: [{variant_id, tiers:
 * [{min_quantity, max_quantity, amount}]}]}` (issue 905): the unit price the cart charges from
 * each quantity up, per variant that has bulk prices. Empty when the product has none, is not
 * visible to the publishable key, or the client's `features.quantityPrices` is off. Storefront
 * cache tag: `product:<handle>`.
 */
export async function GET(req: MedusaStoreRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const channels = req.publishable_key_context?.sales_channel_ids ?? [];
  const shown =
    (await quantityPricesEnabled()) && (await visibleProductIds(req.scope, [id], channels)).has(id);
  res.json({ quantity_prices: shown ? await storeQuantityPrices(req.scope, id) : [] });
}
