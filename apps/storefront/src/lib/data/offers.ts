import "server-only";
import { liveCampaigns, toCampaigns } from "../catalog/campaigns.ts";
import { toCoupons, type Coupon } from "../catalog/coupons.ts";
import { MedusaUnavailableError, storeGet } from "./store.ts";
import { tags } from "./tags.ts";

/**
 * The public coupon codes (issue 243; GET /store/offers/coupons). Cached under `listing` with the
 * usual 10-minute safety net (a promotion change sends no revalidation); an ended code is dropped
 * at render. A backend without the route (404) has none.
 */
export async function getCoupons(now = Date.now()): Promise<Coupon[]> {
  const res = await storeGet<{ coupons?: unknown }>("/store/offers/coupons", {
    tags: [tags.listing],
  });
  return toCoupons(res?.coupons, now);
}

/**
 * Whether anything runs on /offers now, for the header's "Offers & Deals" link (issue 243): a
 * live campaign, the live flash deal or a public coupon. Decided at render from the same cached
 * reads as the hub (campaigns from the storefront settings the layout already has; the deal and
 * the coupons under `listing`, no shorter expiry), so it changes with the cached page, not per
 * shopper. A down backend means no link.
 */
export async function offersLive(campaignPages: unknown, now = Date.now()): Promise<boolean> {
  if (liveCampaigns(toCampaigns(campaignPages), now).length) return true;
  try {
    const [deal, coupons] = await Promise.all([
      storeGet<{ flash_deal: { ends_at: string; products: unknown[] } | null }>(
        "/store/flash-deals",
        { tags: [tags.listing] },
      ),
      getCoupons(now),
    ]);
    const d = deal?.flash_deal;
    return (!!d && Date.parse(d.ends_at) > now && d.products.length > 0) || coupons.length > 0;
  } catch (err) {
    if (err instanceof MedusaUnavailableError) return false;
    throw err;
  }
}
