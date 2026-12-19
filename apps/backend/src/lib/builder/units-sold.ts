import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

/**
 * "N sold" on the builder's Best value camera (#1439, owner 19 Dec 2026): units of each variant
 * sold in the last `UNITS_SOLD_WINDOW_DAYS` days (`@technova/clients/builder-engine`, which hides
 * counts below `UNITS_SOLD_MIN`). Per variant, because the builder offers and picks cameras by
 * variant.
 *
 * Sold means handed to the customer (the store status "Delivered", docs/architecture/
 * order-statuses.md, which is also how a showroom pickup is closed):
 * - the units of each order line marked delivered (`delivered_quantity`), or all of them when
 *   the order itself is `completed`;
 * - less the units returned and received (`return_received_quantity`);
 * - on orders placed in the window that are not drafts, not deleted and not cancelled;
 * - on the order's current version.
 * The online-payment fee line (`metadata.payment_fee`, no variant) is never a unit. Package
 * (builder) lines are ordinary variant lines, so they count like any other.
 *
 * One aggregate query; only variant ids and totals leave it (no order or customer data).
 */
export const UNITS_SOLD_TTL_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function countUnitsSold(
  container: MedusaContainer,
  windowDays: number,
  now = new Date(),
): Promise<Map<string, number>> {
  const since = new Date(now.getTime() - windowDays * DAY_MS);
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { rows } = (await pg.raw(
    `select li.variant_id,
            sum(greatest(
              case when o.status = 'completed' then oi.quantity else oi.delivered_quantity end
                - oi.return_received_quantity,
              0)) as units
       from order_line_item li
       join order_item oi on oi.item_id = li.id and oi.deleted_at is null
       join "order" o on o.id = oi.order_id and o.version = oi.version
      where li.variant_id is not null
        and li.deleted_at is null
        and (li.metadata -> 'payment_fee') is null
        and o.deleted_at is null
        and o.is_draft_order = false
        and o.status <> 'canceled'
        and o.canceled_at is null
        and o.created_at >= ?
        and o.created_at <= ?
      group by li.variant_id`,
    [since, now],
  )) as { rows: { variant_id: string; units: string | number }[] };
  return new Map(
    rows.map((r) => [r.variant_id, Number(r.units)] as const).filter(([, n]) => n > 0),
  );
}

/**
 * The counts, kept per process for an hour (`UNITS_SOLD_TTL_MS`): read with the builder
 * catalogue, never per request or per product. A failed read is not kept.
 */
let cache: { at: number; units: Promise<Map<string, number>> } | null = null;

export function cachedUnitsSold(container: MedusaContainer, windowDays: number) {
  if (!cache || Date.now() - cache.at > UNITS_SOLD_TTL_MS) {
    const units = countUnitsSold(container, windowDays);
    cache = { at: Date.now(), units };
    units.catch(() => {
      if (cache?.units === units) cache = null;
    });
  }
  return cache.units;
}

/** Drops the cached counts (between tests). */
export function resetUnitsSoldCache() {
  cache = null;
}
