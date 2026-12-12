import "server-only";
import type { QuantityPriceRecord } from "../catalog/quantity-prices.ts";
import { site } from "../site.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

/**
 * A product's bulk prices per variant (issue 905), or [] when the client does not sell with
 * them (`features.quantityPrices`). Cached under the product's tag, which the backend
 * revalidates on every price and price-list change.
 */
export async function getQuantityPrices(product: {
  id: string;
  handle: string;
}): Promise<QuantityPriceRecord[]> {
  if (!site.features.quantityPrices) return [];
  const res = await storeGet<{ quantity_prices: QuantityPriceRecord[] }>(
    `/store/products/${product.id}/quantity-prices`,
    { tags: [tags.product(product.handle)] },
  );
  return res?.quantity_prices ?? [];
}
