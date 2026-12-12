import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, QueryContext } from "@medusajs/framework/utils";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import { priceDropWorkflow } from "../workflows/demand/price-alerts";
import { pricingContext } from "./search/documents";

/**
 * Price history (issue 905). A point is the price a shopper is shown for one unit: Medusa's
 * calculated price in the store's region, so price lists and flash deals count. A point is
 * written only when that amount differs from the variant's last point, so the history is the
 * list of real changes and nothing is ever filled in afterwards.
 *
 * `recordPricePoints` is called for the products an event touched (subscribers/price-history.ts),
 * at a flash deal's start, end and sell-out (lib/flash-deal-refresh.ts) and once for the whole
 * catalogue by `price-history:baseline`. A variant without a price (call for price) gets no
 * point; its history continues when it has a price again.
 */
export const HISTORY_DAYS = 180;
const DAY_MS = 86_400_000;

type Point = { variant_id: string; amount: number; recorded_at: Date | string };

const service = (container: MedusaContainer) =>
  container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);

/** The variants' points, oldest first. */
async function pointsOf(container: MedusaContainer, variantIds: string[]): Promise<Point[]> {
  if (!variantIds.length) return [];
  return (await service(container).listVariantPricePoints(
    { variant_id: variantIds },
    { select: ["variant_id", "amount", "recorded_at"], order: { recorded_at: "ASC" }, take: null },
  )) as Point[];
}

/**
 * Writes a point for every variant of `productIds` whose price is not its last point's; answers
 * how many. Calls in one process run one after another: one edit fires several events at once,
 * and two of them reading the same last point would both write. (The server and the worker can
 * still write the same amount twice; reading collapses that.)
 */
let queue: Promise<unknown> = Promise.resolve();
export function recordPricePoints(
  container: MedusaContainer,
  productIds: string[],
  now = new Date(),
): Promise<number> {
  const run = queue.then(() => record(container, productIds, now));
  queue = run.catch(() => undefined);
  return run;
}

/** The price shown for one unit of each priced variant of `productIds` (no call for price). */
export async function currentPrices(
  container: MedusaContainer,
  productIds: string[],
): Promise<Map<string, number>> {
  const current = new Map<string, number>();
  const ids = [...new Set(productIds.filter(Boolean))];
  const pricing = await pricingContext(container);
  if (!ids.length || !pricing) return current;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: [
      "id",
      "variants.id",
      "variants.calculated_price.*",
      "variants.price_info.call_for_price",
    ],
    filters: { id: ids },
    context: { variants: { calculated_price: QueryContext(pricing) } },
  });
  for (const p of data as {
    variants?: {
      id: string;
      calculated_price?: { calculated_amount?: unknown } | null;
      price_info?: { call_for_price?: boolean | null } | null;
    }[];
  }[]) {
    for (const v of p.variants ?? []) {
      const amount = v.calculated_price?.calculated_amount;
      if (amount == null || v.price_info?.call_for_price) continue;
      current.set(v.id, Math.round(Number(amount)));
    }
  }
  return current;
}

async function record(container: MedusaContainer, productIds: string[], now: Date) {
  const current = await currentPrices(container, productIds);
  const last = new Map<string, number>();
  for (const point of await pointsOf(container, [...current.keys()])) {
    last.set(point.variant_id, point.amount);
  }
  const changed = [...current].filter(([id, amount]) => last.get(id) !== amount);
  if (changed.length) {
    await service(container).createVariantPricePoints(
      changed.map(([variant_id, amount]) => ({ variant_id, amount, recorded_at: now })),
    );
    // Price alerts (issue 905) whose target the new price has reached. Never fails the record.
    await priceDropWorkflow(container)
      .run({ input: { variant_ids: changed.map(([id]) => id) } })
      .catch((err: Error) =>
        container
          .resolve(ContainerRegistrationKeys.LOGGER)
          .warn(`[price-alert] check failed: ${err.message}`),
      );
  }
  return changed.length;
}

/**
 * For the product page: per variant, the price changes of the last `HISTORY_DAYS` days, oldest
 * first, plus the last point before that window (the price the window opens with).
 */
export async function storePriceHistory(
  container: MedusaContainer,
  variantIds: string[],
  now = new Date(),
): Promise<{ variant_id: string; points: { at: string; amount: number }[] }[]> {
  const from = now.getTime() - HISTORY_DAYS * DAY_MS;
  const byVariant = new Map<string, Point[]>();
  for (const point of await pointsOf(container, variantIds)) {
    const list = byVariant.get(point.variant_id) ?? [];
    const at = new Date(point.recorded_at).getTime();
    const last = list.at(-1);
    if (last?.amount === point.amount) continue; // the same amount written twice
    // Only the newest of the points before the window is kept.
    if (last && at < from) list.pop();
    list.push(point);
    byVariant.set(point.variant_id, list);
  }
  return [...byVariant].map(([variant_id, points]) => ({
    variant_id,
    points: points.map((p) => ({
      at: new Date(p.recorded_at).toISOString(),
      amount: p.amount,
    })),
  }));
}
