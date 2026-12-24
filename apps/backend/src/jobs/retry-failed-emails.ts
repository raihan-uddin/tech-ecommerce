import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, NotificationStatus } from "@medusajs/framework/utils";
import { demandSettings } from "../lib/demand-settings";
import { backInStockKey } from "../lib/email/back-in-stock";
import { MAX_EMAIL_ATTEMPTS } from "../lib/email/order-emails";
import { emailChannelOff, eventForQueuedTemplate } from "../lib/notifications/gate";
import { revalidateWaitingCount } from "../lib/waiting-count";
import { reviewRequestHour } from "../lib/email/review-request";
import { BACK_IN_STOCK, PRICE_DROP, REVIEW_REQUEST } from "../lib/email/templates";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import { backInStockWorkflow } from "../workflows/demand/back-in-stock";
import { priceDropWorkflow } from "../workflows/demand/price-alerts";

/** Failed emails are retried every 10 minutes, at most MAX_EMAIL_ATTEMPTS times, for one day. */
export { MAX_EMAIL_ATTEMPTS };
const WINDOW_MS = 24 * 60 * 60 * 1000;
/** Emails that follow the shop's Notify me switch (back in stock, price drop). */
const NOTIFY_ME_TEMPLATES: string[] = [BACK_IN_STOCK, PRICE_DROP];

/**
 * Retries failed emails (#487), for example while Brevo is down or before the email connector is
 * configured. Re-creating a notification with the same idempotency key re-sends only a failed
 * one (Medusa never re-sends a successful key). The attempt count lives in `data._attempts`.
 */
export async function retryFailedEmails(container: MedusaContainer, now = new Date()) {
  const notifications = container.resolve(Modules.NOTIFICATION);
  const failed = await notifications.listNotifications(
    // `status` is a real column but missing from FilterableNotificationProps.
    {
      channel: "email",
      status: NotificationStatus.FAILURE,
      created_at: { $gte: new Date(now.getTime() - WINDOW_MS).toISOString() },
    } as Parameters<typeof notifications.listNotifications>[0],
    { take: 100, order: { created_at: "ASC" } },
  );
  let retried = 0;
  // Notify me off (Business & legal → Stock, #1430): its emails wait, retried once it is on again.
  const notifyOn = (await demandSettings(container)).notify_me;
  // The DTO type omits idempotency_key, but the module returns it.
  for (const n of failed as ((typeof failed)[number] & { idempotency_key?: string | null })[]) {
    const attempts = Number((n.data as { _attempts?: number } | null)?._attempts ?? 1);
    if (!n.idempotency_key || attempts >= MAX_EMAIL_ATTEMPTS) continue;
    if (!notifyOn && NOTIFY_ME_TEMPLATES.includes(n.template ?? "")) continue;
    // A review request (issue 559) is not sent at night: it waits for the morning.
    if (n.template === REVIEW_REQUEST && !reviewRequestHour(now)) continue;
    retried++;
    await notifications
      .createNotifications({
        to: n.to,
        channel: n.channel,
        template: n.template ?? "",
        data: { ...(n.data ?? {}), _attempts: attempts + 1 },
        idempotency_key: n.idempotency_key,
        trigger_type: n.trigger_type,
        resource_id: n.resource_id,
        resource_type: n.resource_type,
      })
      .catch(() => undefined); // stays failed; the next run tries again
  }
  if (retried) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[email] retried ${retried} failed email(s)`);
  }
}

/**
 * "Notify me" alerts (#496). Waiting alerts whose product has stock are handed over again: they
 * waited because the email connector was not configured, or a stock event was missed. An alert
 * left in `sending` for a day (its email was never queued or never settled) becomes `failed`.
 * An alert in `sending` for over STALE_MS whose email was never queued (a worker crashed after
 * the claim, issue 857) goes back to `active`, keeping its place in the queue, and is handed over
 * again with the others.
 */
export async function sweepStockAlerts(container: MedusaContainer) {
  const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
  await demand.updateStockAlerts({
    selector: { status: "sending", updated_at: { $lt: new Date(Date.now() - WINDOW_MS) } },
    data: { status: "failed" },
  });
  await requeueStaleStockAlerts(container);
  const waiting = await demand.listStockAlerts(
    { status: "active" },
    { select: ["variant_id"], take: 1000, order: { created_at: "ASC" } },
  );
  const variant_ids = [...new Set(waiting.map((a) => a.variant_id))];
  if (variant_ids.length) await backInStockWorkflow(container).run({ input: { variant_ids } });
}

/** A claimed alert has this long to get its email queued before it goes back in the queue. */
const STALE_MS = 30 * 60 * 1000;

async function requeueStaleStockAlerts(container: MedusaContainer) {
  // Back-in-stock emails switched off: nothing is queued on purpose; those alerts fail after a day.
  const event = eventForQueuedTemplate(BACK_IN_STOCK);
  if (event && (await emailChannelOff(container, event))) return;
  const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
  const stale = await demand.listStockAlerts(
    { status: "sending", updated_at: { $lt: new Date(Date.now() - STALE_MS) } },
    { select: ["id", "variant_id", "product_id", "email", "rearm_count"], take: 1000 },
  );
  if (!stale.length) return;
  const notifications = container.resolve(Modules.NOTIFICATION);
  const queued = await notifications.listNotifications(
    // `idempotency_key` is a real column but missing from FilterableNotificationProps.
    { idempotency_key: stale.map(backInStockKey) } as Parameters<
      typeof notifications.listNotifications
    >[0],
    { select: ["idempotency_key"], take: stale.length },
  );
  const has = new Set(
    (queued as { idempotency_key?: string | null }[]).map((n) => n.idempotency_key),
  );
  // Rows of the same product and address go out as one email (issue 1095): the group is queued
  // when any of its keys is.
  const group = (a: { variant_id: string; email: string }) => `${a.variant_id}\u0000${a.email}`;
  const queuedGroups = new Set(stale.filter((a) => has.has(backInStockKey(a))).map(group));
  const ids = stale.filter((a) => !queuedGroups.has(group(a))).map((a) => a.id);
  if (!ids.length) return;
  await demand.updateStockAlerts({
    selector: { id: ids, status: "sending" },
    data: { status: "active" },
  });
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .warn(`[demand] ${ids.length} stock alert(s) claimed but never queued: back in the queue`);
  const requeued = new Set(ids);
  await revalidateWaitingCount(
    container,
    stale.filter((a) => requeued.has(a.id)).map((a) => a.product_id),
  );
}

/**
 * Price alerts (issue 905), the same way: waiting alerts whose price is at or below the target
 * are handed over again, and one left in `sending` for a day becomes `failed`.
 */
export async function sweepPriceAlerts(container: MedusaContainer) {
  const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
  await demand.updatePriceAlerts({
    selector: { status: "sending", updated_at: { $lt: new Date(Date.now() - WINDOW_MS) } },
    data: { status: "failed" },
  });
  const waiting = await demand.listPriceAlerts(
    { status: "active" },
    { select: ["variant_id"], take: 1000, order: { created_at: "ASC" } },
  );
  const variant_ids = [...new Set(waiting.map((a) => a.variant_id))];
  if (variant_ids.length) await priceDropWorkflow(container).run({ input: { variant_ids } });
}

export default async function job(container: MedusaContainer) {
  await retryFailedEmails(container);
  await sweepStockAlerts(container);
  await sweepPriceAlerts(container);
}

export const config = { name: "retry-failed-emails", schedule: "*/10 * * * *" };
