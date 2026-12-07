import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { isFlashWindow, listFlashLists, listProductIds } from "../lib/flash-deal";
import { syncSearchProducts } from "../lib/search/sync";
import { revalidateProducts } from "../lib/storefront-revalidate";

/**
 * Flash deals start and end by the clock, with no staff action and so no event (issue 1073).
 * Every minute this looks for a flash list whose start or end falls within the next minute and
 * sets a timer for that moment: the list's products are re-indexed and the storefront's listings
 * and product pages revalidated, so the Flash Deals section and the deal prices appear and
 * disappear on time without a deploy. A timer lost to a restart is covered by the storefront's
 * own cache lifetime (10 minutes) and by its countdown, which hides the section at zero.
 */
export const LOOKAHEAD_MS = 60_000;
/** After the boundary, so the Store API already answers for the new state. */
export const SETTLE_MS = 1000;

const scheduled = new Set<string>();

/** The start and end moments of `lists` that fall in (now, now + LOOKAHEAD_MS]. */
export function upcomingBoundaries(
  lists: readonly {
    id: string;
    starts_at?: Date | string | null;
    ends_at?: Date | string | null;
  }[],
  now: number,
): { id: string; at: number }[] {
  return lists.flatMap((l) =>
    [l.starts_at, l.ends_at]
      .map((d) => (d ? new Date(d).getTime() : NaN))
      .filter((at) => at > now && at <= now + LOOKAHEAD_MS)
      .map((at) => ({ id: l.id, at })),
  );
}

export async function refreshDealProducts(container: MedusaContainer, listId: string) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const products = await listProductIds(container, listId);
    await syncSearchProducts(container, products).catch((err: Error) =>
      logger.warn(`[flash-deal] search sync failed: ${err.message}`),
    );
    await revalidateProducts(container, products);
  } catch (err) {
    logger.warn(`[flash-deal] refresh of ${listId} failed: ${(err as Error).message}`);
  }
}

export default async function job(container: MedusaContainer) {
  const lists = (await listFlashLists(container)).filter(isFlashWindow);
  for (const { id, at } of upcomingBoundaries(lists, Date.now())) {
    const key = `${id}:${at}`;
    if (scheduled.has(key)) continue;
    scheduled.add(key);
    setTimeout(
      () => {
        scheduled.delete(key);
        void refreshDealProducts(container, id);
      },
      at - Date.now() + SETTLE_MS,
    ).unref();
  }
}

export const config = { name: "flash-deal-boundaries", schedule: "* * * * *" };
