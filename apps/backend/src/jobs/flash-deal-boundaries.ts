import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { isFlashWindow, listFlashLists, listProductIds } from "../lib/flash-deal";
import { syncSearchProducts } from "../lib/search/sync";
import { revalidateProducts } from "../lib/storefront-revalidate";

/**
 * Flash deals start and end by the clock, with no staff action and so no event (issue 1073).
 * Every minute this looks for a flash list whose start or end falls between the end of the last
 * run's window and a minute from now, and sets a timer for that moment: the list's products are re-indexed and the storefront's listings
 * and product pages revalidated, so the Flash Deals section and the deal prices appear and
 * disappear on time without a deploy. A timer lost to a restart is covered by the storefront's
 * own cache lifetime (10 minutes) and by its countdown, which hides the section at zero.
 */
export const LOOKAHEAD_MS = 60_000;
/** After the boundary, so the Store API already answers for the new state. */
export const SETTLE_MS = 1000;

const scheduled = new Set<string>();
/** Where the last run's window ended: the next one starts there, so a late run leaves no gap. */
let lastHorizon: number | undefined;

/** The start and end moments of `lists` that fall in (from, to]. */
export function boundariesBetween(
  lists: readonly {
    id: string;
    starts_at?: Date | string | null;
    ends_at?: Date | string | null;
  }[],
  from: number,
  to: number,
): { id: string; at: number }[] {
  return lists.flatMap((l) =>
    [l.starts_at, l.ends_at]
      .map((d) => (d ? new Date(d).getTime() : NaN))
      .filter((at) => at > from && at <= to)
      .map((at) => ({ id: l.id, at })),
  );
}

/**
 * The window one run covers: from where the previous run stopped (the first run looks one
 * window back) to LOOKAHEAD_MS from now. Returns the new horizon to remember.
 */
export function runWindow(now: number, previousHorizon: number | undefined) {
  return { from: previousHorizon ?? now - LOOKAHEAD_MS, to: now + LOOKAHEAD_MS };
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
  const { from, to } = runWindow(Date.now(), lastHorizon);
  lastHorizon = to;
  for (const { id, at } of boundariesBetween(lists, from, to)) {
    const key = `${id}:${at}`;
    if (scheduled.has(key)) continue;
    scheduled.add(key);
    // A boundary already behind us (a late run) is refreshed right away.
    setTimeout(
      () => {
        scheduled.delete(key);
        void refreshDealProducts(container, id);
      },
      Math.max(0, at - Date.now()) + SETTLE_MS,
    ).unref();
  }
}

export const config = { name: "flash-deal-boundaries", schedule: "* * * * *" };
