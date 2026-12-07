import "server-only";
import { buildFlashDeal, type FlashDeal, type FlashDealRecord } from "../catalog/flash-deal.ts";
import type { ProductRecord } from "../catalog/products.ts";
import { PRODUCT_FIELDS } from "./products.ts";
import { getRegion } from "./regions.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

// One Store API page: a deal with more products shows the first 100 (by product id), on the
// home page and on /deals. The admin widget says so.
const MAX_PRODUCTS = 100;

/**
 * The flash deal that is live now with its product cards, or null (issue 1073). Cached under
 * `listing`, which the backend revalidates on every price, stock and price-list change and at the
 * deal's start and end. The product read also expires at the end time by itself, so a page that
 * shows the deal is rebuilt then even if that call is lost; the rebuild drops the section because
 * the end has passed.
 */
export async function getFlashDeal(now = new Date()): Promise<FlashDeal | null> {
  const res = await storeGet<{ flash_deal: FlashDealRecord | null }>("/store/flash-deals", {
    tags: [tags.listing],
    // Claimed counts and a deal's start reach the page within a minute even if a call is lost.
    revalidate: 60,
  });
  const record = res?.flash_deal;
  const secondsLeft = record ? (new Date(record.ends_at).getTime() - now.getTime()) / 1000 : 0;
  if (!record || !(secondsLeft > 0)) return null;
  const ids = record.products.map((p) => p.id).slice(0, MAX_PRODUCTS);
  if (!ids.length) return null;
  const region = await getRegion();
  const products = await storeGet<{ products: ProductRecord[] }>("/store/products", {
    query: { id: ids, fields: PRODUCT_FIELDS, region_id: region.id, limit: ids.length },
    tags: [tags.listing],
    revalidate: Math.ceil(secondsLeft) + 1,
  });
  return buildFlashDeal(record, products?.products ?? [], now);
}
