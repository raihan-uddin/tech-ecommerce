import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import { demandSettings } from "./demand-settings";
import { revalidateStorefront } from "./settings/revalidate";
import { getStockState } from "./stock-state";

// "N people are waiting for this" on a sold-out product page (issue 817). Off by default; shown
// only from `waiting_count_min` people (at least 2, default 3), so a page never says "1 person".
// Only the number leaves the API, never who.

export const DEFAULT_WAITING_MIN = 3;

/** Whether the count is shown (it needs Notify me on too), and from how many people. */
export async function waitingSetting(container: MedusaContainer) {
  const value = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
    .getSetting("demand")) as { waiting_count?: boolean; waiting_count_min?: number } | null;
  const min = value?.waiting_count_min;
  return {
    on: value?.waiting_count === true && (await demandSettings(container)).notify_me,
    min: typeof min === "number" && min >= 2 ? min : DEFAULT_WAITING_MIN,
  };
}

/**
 * The count to show on the product page, or null: off, fewer people than the minimum, or not a
 * published product that is sold out (the only page that shows it), so the route says nothing
 * about other products.
 */
export async function publicWaitingCount(
  container: MedusaContainer,
  productId: string,
): Promise<number | null> {
  const { on, min } = await waitingSetting(container);
  if (!on) return null;
  const [product] = await container
    .resolve(Modules.PRODUCT)
    .listProducts({ id: productId, status: "published" }, { select: ["id"], take: 1 });
  if (!product) return null;
  if ((await getStockState(container, [productId]))[productId]?.stock_state !== "out") return null;
  const n = await container.resolve<DemandModuleService>(DEMAND_MODULE).waitingCount(productId);
  return n >= min ? n : null;
}

/**
 * The waiting count of these products may have changed (a sign-up, a cancel, a hand-over): their
 * product pages are revalidated (`product:<handle>`), and nothing else, so the listings and the
 * search index stay cached. Only while the count is shown. Never throws.
 */
export async function revalidateWaitingCount(container: MedusaContainer, productIds: string[]) {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return;
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    if (!(await waitingSetting(container)).on) return;
    const products = await container
      .resolve(Modules.PRODUCT)
      .listProducts({ id: ids }, { select: ["handle"] });
    const tags = products.flatMap((p) => (p.handle ? [`product:${p.handle}`] : []));
    if (tags.length) await revalidateStorefront({ tags }, logger);
  } catch (err) {
    logger.warn(`[demand] waiting count revalidation failed: ${(err as Error).message}`);
  }
}
