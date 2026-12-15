import "server-only";
import { cache } from "react";
import { descendantIds, type CategoryRecord } from "../catalog/categories.ts";
import {
  CAMPAIGN_PRODUCTS_MAX,
  campaignProducts,
  secondsToNextChange,
  toCampaigns,
  type Campaign,
} from "../catalog/campaigns.ts";
import { toCardProduct, type CardProduct, type ProductRecord } from "../catalog/products.ts";
import { listCategories } from "./categories.ts";
import { PRODUCT_FIELDS } from "./products.ts";
import { getRegion } from "./regions.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

/**
 * The published campaigns (issues 242-244), from admin → Campaign pages. Cached under `settings`
 * like the rest of the storefront settings (a save revalidates it). Unlike
 * `getStorefrontSettings`, a down backend throws: a campaign page must not answer 404 then.
 */
export const getCampaigns = cache(async (): Promise<Campaign[]> => {
  const res = await storeGet<{ storefront: { campaign_pages?: unknown } }>(
    "/store/settings/storefront",
    { tags: [tags.settings] },
  );
  return toCampaigns(res?.storefront.campaign_pages);
});

/**
 * The campaign's product cards: its hand-picked products, then its category's (and every
 * sub-category's). Cached under `listing` (prices and stock follow every catalogue change) and
 * expiring at the campaign's next start or end, so the page is rebuilt then.
 */
export async function getCampaignProducts(c: Campaign, now: number): Promise<CardProduct[]> {
  const region = await getRegion();
  const revalidate = secondsToNextChange(c, now);
  const read = (query: Record<string, unknown>) =>
    storeGet<{ products: ProductRecord[] }>("/store/products", {
      query: { fields: PRODUCT_FIELDS, region_id: region.id, ...query },
      tags: [tags.listing],
      ...(revalidate ? { revalidate } : {}),
    });
  let categoryIds: string[] = [];
  if (c.category) {
    const all = (await listCategories()) as unknown as CategoryRecord[];
    const own = all.find((x) => x.handle === c.category);
    if (own) categoryIds = descendantIds(all, own.id);
  }
  const [picked, inCategory] = await Promise.all([
    c.products.length ? read({ handle: c.products, limit: c.products.length }) : null,
    categoryIds.length ? read({ category_id: categoryIds, limit: CAMPAIGN_PRODUCTS_MAX }) : null,
  ]);
  const found = picked?.products ?? [];
  const ordered = c.products.flatMap((h) => found.filter((p) => p.handle === h));
  return campaignProducts(
    ordered.map(toCardProduct),
    (inCategory?.products ?? []).map(toCardProduct),
  );
}
