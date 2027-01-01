import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { withOrderMetadataLock } from "../lib/order-metadata";
import { openOrderChange } from "../lib/order-return";
import { holdBlock, loadHold, pickupHold } from "../lib/pickup-hold";
import { SHOWROOM_PROVIDER } from "../lib/seed-store";
import { expirePickupHoldWorkflow, lateHoldBlock } from "../workflows/orders/expire-pickup-hold";
import { failureOf } from "../lib/db-failure";

/** Orders one run cancels at most; the rest wait for the next run. */
export const HOLD_BATCH = 100;

/**
 * Orders whose cancel failed, and when: left out for RETRY_AFTER_MS, so an order that keeps
 * failing does not take a place in every batch. In memory, per worker: a restart tries them again.
 */
export const failedHolds = new Map<string, number>();
export const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

/**
 * Cancels the unpaid pickup orders placed more than the hold time ago, oldest first. Returns how
 * many were cancelled. Safe to run twice at once: each order is checked again under its metadata
 * lock (the one staff notes, "ready for pickup" and a customer's own cancel take), so only one
 * run cancels and audits it. An order staff have a change open on is skipped until a later run; one
 * that fails is logged and tried again a day later.
 */
export async function expirePickupHolds(container: MedusaContainer, now = new Date()) {
  const hold = await pickupHold(container);
  if (!hold) return 0;
  const { hours } = hold;
  const cutoff = new Date(now.getTime() - hours * 60 * 60 * 1000);
  // An order placed before the hold was switched on counts from the switch-on: until the hold
  // time has passed since then, nothing is due.
  if (hold.since.getTime() >= cutoff.getTime()) return 0;
  for (const [id, at] of failedHolds) {
    if (now.getTime() - at >= RETRY_AFTER_MS) failedHolds.delete(id);
  }
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  // Every check below is here too: an order they refuse stays pending (paid, packed, not a pickup,
  // another payment method, a change staff left open), and enough of those would fill every batch.
  const { rows } = await pg.raw(
    `select o.id
       from "order" o
      where o.status = 'pending' and o.is_draft_order = false and o.deleted_at is null
        and o.created_at < ?
        and exists (
          select 1 from order_payment_collection opc
            join payment p on p.payment_collection_id = opc.payment_collection_id
           where opc.order_id = o.id and opc.deleted_at is null and p.deleted_at is null
             and p.provider_id = ?)
        and not exists (
          select 1 from order_payment_collection opc
            join payment p on p.payment_collection_id = opc.payment_collection_id
           where opc.order_id = o.id and opc.deleted_at is null and p.deleted_at is null
             and (p.provider_id <> ? or p.captured_at is not null or exists (
               select 1 from capture c where c.payment_id = p.id and c.deleted_at is null)))
        and not exists (
          select 1 from order_fulfillment ofl
            join fulfillment f on f.id = ofl.fulfillment_id
           where ofl.order_id = o.id and ofl.deleted_at is null and f.deleted_at is null
             and f.canceled_at is null)
        and not exists (
          select 1 from order_change oc
           where oc.order_id = o.id and oc.deleted_at is null
             and oc.status in ('pending', 'requested'))
        and exists (
          select 1 from order_shipping os
           where os.order_id = o.id and os.version = o.version and os.deleted_at is null)
        and not exists (
          select 1 from order_shipping os
            join order_shipping_method osm on osm.id = os.shipping_method_id
           where os.order_id = o.id and os.version = o.version and os.deleted_at is null
             and not exists (
               select 1 from shipping_option so
                 join service_zone sz on sz.id = so.service_zone_id and sz.deleted_at is null
                 join fulfillment_set fs on fs.id = sz.fulfillment_set_id and fs.deleted_at is null
                where so.id = osm.shipping_option_id and so.deleted_at is null
                  and fs.type = 'pickup'))
      order by o.created_at
      limit ?`,
    [cutoff.toISOString(), SHOWROOM_PROVIDER, SHOWROOM_PROVIDER, HOLD_BATCH + failedHolds.size],
  );
  const due = (rows as { id: string }[]).filter((r) => !failedHolds.has(r.id)).slice(0, HOLD_BATCH);
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  let cancelled = 0;
  for (const { id } of due) {
    try {
      const done = await withOrderMetadataLock(container, id, async () => {
        const { order, pickup } = await loadHold(container, id);
        if (!order || holdBlock(order, pickup, cutoff)) return false;
        // Core's cancel would cancel the payment and then fail on the open change.
        if (await openOrderChange(container, id)) {
          logger.warn(`[pickup hold] order ${id} skipped: staff have a change open; next run`);
          return false;
        }
        try {
          await expirePickupHoldWorkflow(container).run({
            input: {
              order_id: id,
              hold_hours: hours,
              cutoff: cutoff.toISOString(),
              placed_at: new Date(order.created_at).toISOString(),
            },
          });
        } catch (err) {
          // Paid or packed between the check and the cancel (those routes take no lock).
          if (lateHoldBlock(err)) return false;
          throw err;
        }
        return true;
      });
      if (done) cancelled++;
    } catch (err) {
      failedHolds.set(id, now.getTime());
      logger.error(`[pickup hold] order ${id} not cancelled, next try in a day: ${failureOf(err)}`);
    }
  }
  return cancelled;
}

/**
 * Pickup hold time (issue 524): every 15 minutes, cancels the unpaid "Pay at showroom" pickup
 * orders placed longer ago than the hold time of Admin → Payments. Does nothing while no hold
 * time is set.
 */
export default async function expirePickupHoldsJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const n = await expirePickupHolds(container);
    if (n) logger.info(`[pickup hold] ${n} unpaid pickup order(s) cancelled after the hold time`);
  } catch (err) {
    logger.error(`[pickup hold] expiry failed: ${failureOf(err)}`);
  }
}

export const config = { name: "expire-pickup-holds", schedule: "5-59/15 * * * *" };
