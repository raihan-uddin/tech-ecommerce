import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { orderAlertRecipients, queueEmail } from "../lib/email/order-emails";
import { STAFF_UNFINISHED_ORDERS } from "../lib/email/templates";
import { finishPaidOrders } from "../lib/payments/finish-paid-order";
import { LEFT_AFTER_MS, tidyUpUnfinished, unfinishedBetween } from "../lib/unfinished-orders";

const MINUTE_MS = 60 * 1000;

/**
 * Tells the order-alert recipients about unfinished orders: one email per address and run at most,
 * with a list, and each order once. The last such email to an address says how far that address was
 * told (`data.until`); a failed one is retried by `retry-failed-emails`. A new address, and the
 * first run in a shop, hears about all of them once.
 */
export async function announceUnfinished(container: MedusaContainer, now = new Date()) {
  const until = new Date(
    Math.floor((now.getTime() - LEFT_AFTER_MS) / MINUTE_MS) * MINUTE_MS,
  ).toISOString();
  let announced = 0;
  for (const to of await orderAlertRecipients(container)) {
    const since = (await toldUntil(container, to)) ?? new Date(0).toISOString();
    if (until <= since) continue;
    const { count } = await unfinishedBetween(container, since, until, 1);
    if (!count) continue;
    await queueEmail(container, {
      to,
      template: STAFF_UNFINISHED_ORDERS,
      ref: { since, until },
      idempotency_key: `${STAFF_UNFINISHED_ORDERS}:${until}:${to.toLowerCase()}`,
      trigger: "order.unfinished",
    });
    announced = Math.max(announced, count);
  }
  return announced;
}

async function toldUntil(container: MedusaContainer, to: string): Promise<string | undefined> {
  const notifications = container.resolve(Modules.NOTIFICATION);
  const [last] = await notifications.listNotifications(
    // `template` is a real column but missing from FilterableNotificationProps.
    { channel: "email", template: STAFF_UNFINISHED_ORDERS, to } as Parameters<
      typeof notifications.listNotifications
    >[0],
    { take: 1, order: { created_at: "DESC" } },
  );
  return (last?.data as { until?: string } | null)?.until;
}

/** A worker that dies lets go of the lock after this many seconds; a live one keeps renewing it. */
const LOCK_EXPIRE_S = 60;

/** One run at a time across all workers: a second one leaves the work to the first. */
export default async function job(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  let started = false;
  const run = async () => {
    started = true;
    const { carts, holds } = await tidyUpUnfinished(container);
    if (carts || holds) {
      logger.info(`[unfinished orders] ${carts} cart(s) and ${holds} stock hold(s) tidied up`);
    }
    const paid = await finishPaidOrders(
      container,
      new Date(Date.now() - LEFT_AFTER_MS).toISOString(),
    );
    if (paid) logger.info(`[unfinished orders] ${paid} paid order(s) finished`);
    const n = await announceUnfinished(container);
    if (n) logger.warn(`[unfinished orders] ${n} order(s) not finished: staff are told`);
  };
  try {
    await container
      .resolve(Modules.LOCKING)
      .execute("unfinished-orders", run, { timeout: 1, expire: LOCK_EXPIRE_S });
  } catch (err) {
    const { name } = err as Error;
    if (started) logger.error(`[unfinished orders] run failed: ${name}`);
    else logger.info(`[unfinished orders] run skipped, the lock was not free: ${name}`);
  }
}

// Between the runs of retry-failed-emails and staff-request-alerts.
export const config = { name: "unfinished-orders", schedule: "8-59/10 * * * *" };
