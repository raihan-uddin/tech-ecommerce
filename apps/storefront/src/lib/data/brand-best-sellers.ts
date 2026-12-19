import "server-only";
import { MedusaUnavailableError, storeGet } from "./store.ts";
import { tags } from "./tags.ts";

/**
 * The brand's products ranked by units delivered in the last 30 days (issue 165,
 * GET /store/brands/:handle/best-sellers, an hourly aggregate in the backend): product handles,
 * best first. Empty when nothing sold, the route is missing or Medusa is down: the section is
 * then left out (or shows the shop's own pick).
 */
export async function getBrandBestSellers(handle: string): Promise<string[]> {
  try {
    const res = await storeGet<{ products?: unknown }>(
      `/store/brands/${encodeURIComponent(handle)}/best-sellers`,
      { tags: [tags.listing] },
    );
    const list = res?.products;
    return Array.isArray(list) ? list.filter((h): h is string => typeof h === "string") : [];
  } catch (err) {
    if (err instanceof MedusaUnavailableError) return [];
    throw err;
  }
}
