import "server-only";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

/**
 * "N people are waiting for this" on a sold-out product page (issue 817): the backend's public
 * count, or null when the shop does not show one. Cached with the product page (`product:<handle>`,
 * which the backend revalidates when the count changes) and `settings` (the switch and the
 * minimum), so the page stays static. A failed read shows nothing; it never breaks the page.
 */
export async function getWaitingCount(
  productId: string,
  handle: string,
  soldOut: boolean,
): Promise<number | null> {
  if (!soldOut) return null;
  try {
    const res = await storeGet<{ count: number | null }>(`/store/demand/waiting/${productId}`, {
      tags: [tags.product(handle), tags.settings],
    });
    const n = res?.count;
    return typeof n === "number" && Number.isInteger(n) && n >= 2 ? n : null;
  } catch {
    return null;
  }
}
