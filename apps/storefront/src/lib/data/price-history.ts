import "server-only";
import type { PriceHistoryRecord } from "../catalog/price-history.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

/**
 * A product's recorded price changes per variant (issue 905). Cached under the product's tag,
 * which the backend revalidates on every price and price-list change.
 */
export async function getPriceHistory(product: {
  id: string;
  handle: string;
}): Promise<PriceHistoryRecord[]> {
  const res = await storeGet<{ price_history: PriceHistoryRecord[] }>(
    `/store/products/${product.id}/price-history`,
    { tags: [tags.product(product.handle)] },
  );
  return res?.price_history ?? [];
}
