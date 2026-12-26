import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, NotificationStatus } from "@medusajs/framework/utils";
import { demandSettings } from "../lib/demand-settings";
import { backInStockKey } from "../lib/email/back-in-stock";
import { interrupted, type NotificationRows, type SendMarks } from "../lib/email/interrupted";
import { EMAIL_RETRY_WINDOW_MS, MAX_EMAIL_ATTEMPTS, retryDue } from "../lib/email/order-emails";
import { emailChannelOff, eventForQueuedTemplate } from "../lib/notifications/gate";
import { ERASED_RECIPIENT } from "../lib/personal-data";
import { revalidateWaitingCount } from "../lib/waiting-count";
import { reviewRequestHour } from "../lib/email/review-request";
import { BACK_IN_STOCK, PRICE_DROP, RETRIED, REVIEW_REQUEST } from "../lib/email/templates";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import { availableQuantities, backInStockWorkflow } from "../workflows/demand/back-in-stock";
import { priceDropWorkflow } from "../workflows/demand/price-alerts";

/** Failed emails are retried in steps (`retryDue`), at most MAX_EMAIL_ATTEMPTS tries, for one day. */
export { MAX_EMAIL_ATTEMPTS };
const WINDOW_MS = EMAIL_RETRY_WINDOW_MS;
/** Failed emails read per query, and retried per run. */
const PAGE = 100;
/** Emails that follow the shop's Notify me switch (back in stock, price drop). */
const NOTIFY_ME_TEMPLATES: string[] = [BACK_IN_STOCK, PRICE_DROP];
/** Its turn in `RETRIED`. Any other template (-1) is left alone. */
const priorityOf = (n: { template?: string | null }) =>
  RETRIED.findIndex((templates) => templates.includes(n.template ?? ""));
/** A run stops after this long (each email can wait 15 s for Brevo), before the next one starts. */
const RUN_MS = 8 * 60 * 1000;

/**
 * Retries failed emails (#487), for example while Brevo is down or before the email connector is
 * configured. Re-creating a notification with the same idempotency key re-sends only a failed
 * one (Medusa never re-sends a successful key). The attempt count lives in `data._attempts`.
 *
 * Emails that were cut off while sending (lib/email/interrupted.ts) come first: the same try is
 * repeated while Brevo can tell whether it has the email. After that an order email or alert takes
 * its next step, as twice is better than never; a review request is given up.
 */
export async function retryFailedEmails(
  container: MedusaContainer,
  now = new Date(),
  signal?: AbortSignal,
) {
  const notifications = container.resolve(Modules.NOTIFICATION) as NotificationRows;
  // Every failed email of the day, page by page: rows that used all their tries must not crowd
  // out the ones that can still be sent.
  type Row = Awaited<ReturnType<typeof notifications.listNotifications>>[number] & {
    idempotency_key?: string | null; // returned by the module, missing from its type
  };
  const attemptsOf = (n: Row) => Number((n.data as SendMarks | null)?._attempts ?? 1);
  const started = Date.now();
  const clock = () => new Date(now.getTime() + Date.now() - started);
  const failed: Row[] = [];
  for (let skip = 0; ; skip += PAGE) {
    const page = await notifications.listNotifications(
      // `status` is a real column but missing from FilterableNotificationProps.
      {
        channel: "email",
        status: [NotificationStatus.FAILURE, NotificationStatus.PENDING],
        created_at: { $gte: new Date(now.getTime() - WINDOW_MS).toISOString() },
      } as Parameters<typeof notifications.listNotifications>[0],
      { take: PAGE, skip, order: { created_at: "ASC", id: "ASC" } },
    );
    failed.push(...page);
    if (page.length < PAGE) break;
  }
  // Notify me off (Business & legal → Stock, #1430): its emails wait, retried once it is on again.
  const notifyOn = (await demandSettings(container)).notify_me;
  /** What to do with an email now: this try again, the next one, no more, or nothing yet. */
  const plan = (n: Row, at: Date) => {
    const cut = interrupted(n, at);
    if (cut === "wait" || cut === "repeat") return cut;
    if (attemptsOf(n) >= MAX_EMAIL_ATTEMPTS) return "wait";
    if (cut === "unknown" && n.template === REVIEW_REQUEST) return "give up";
    return retryDue(n.created_at, attemptsOf(n), at) ? "next" : "wait";
  };
  const known = failed.filter(
    (n) => n.idempotency_key && priorityOf(n) >= 0 && n.to !== ERASED_RECIPIENT,
  );
  const giveUp = (n: Row) =>
    notifications
      .updateNotifications({
        id: n.id,
        status: NotificationStatus.FAILURE,
        data: { ...withoutMark(n), _attempts: MAX_EMAIL_ATTEMPTS },
      })
      .catch(() => undefined); // the next run does it
  for (const n of known) if (plan(n, now) === "give up") await giveUp(n);
  const due = known.filter(
    (n) =>
      ["repeat", "next"].includes(plan(n, now)) &&
      (notifyOn || !NOTIFY_ME_TEMPLATES.includes(n.template ?? "")) &&
      // A review request (issue 559) is not sent at night: it waits for the morning.
      (n.template !== REVIEW_REQUEST || reviewRequestHour(now)),
  );
  const soldOut = await soldOutAlerts(container, due);
  // At most PAGE a run: the cut off ones (Brevo soon forgets them), order and staff emails, stock
  // and price alerts, then review requests; the oldest first in each (the sort keeps their order).
  const turn = (n: Row) => (interrupted(n, now) === "repeat" ? -1 : priorityOf(n));
  const batch = due
    .filter((n) => !soldOut.has(n.id))
    .sort((a, b) => turn(a) - turn(b))
    .slice(0, PAGE);
  let retried = 0;
  for (const { id } of batch) {
    // The rest is still due at the next run.
    if (Date.now() - started >= RUN_MS || signal?.aborted) break;
    // Read again: sent, or its address erased, while the emails before it went out.
    const n: Row | null = await notifications.retrieveNotification(id).catch(() => null);
    if (!n || n.status === NotificationStatus.SUCCESS || n.to === ERASED_RECIPIENT) continue;
    const todo = plan(n, clock()); // this run may have taken minutes already
    if (todo === "give up") await giveUp(n);
    if (todo !== "repeat" && todo !== "next") continue;
    retried++;
    const { _sending } = (n.data ?? {}) as SendMarks;
    const data: SendMarks =
      todo === "repeat"
        ? { ...n.data, _sending: _sending ?? new Date(n.created_at).toISOString() }
        : { ...withoutMark(n), _attempts: attemptsOf(n) + 1 };
    try {
      // Written before the send, so a crash from here on leaves this try's number and time.
      await notifications.updateNotifications({
        id: n.id,
        status: NotificationStatus.FAILURE, // Medusa sends only a failed row again
        data: { ...data, _sending: data._sending ?? clock().toISOString() },
      });
      await notifications.createNotifications({
        to: n.to,
        channel: n.channel,
        template: n.template ?? "",
        data,
        idempotency_key: n.idempotency_key,
        trigger_type: n.trigger_type,
        resource_id: n.resource_id,
        resource_type: n.resource_type,
      });
    } catch {
      // Stays failed; the next run tries again.
    }
  }
  if (retried) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[email] retried ${retried} failed email(s)`);
  }
}

/** `null`, not left out: the module merges `data` into what the row has. */
const withoutMark = (n: { data?: Record<string, unknown> | null }): SendMarks => ({
  ...n.data,
  _sending: null,
});

/**
 * Back-in-stock emails whose product sold out again while they waited: not sent, as they would
 * not be true. They keep their tries and go out if stock returns within the day; otherwise the
 * sweep below ends the alert as `failed`.
 */
async function soldOutAlerts(
  container: MedusaContainer,
  rows: { id: string; template?: string | null; data?: Record<string, unknown> | null }[],
): Promise<Set<string>> {
  const alertOf = new Map(
    rows
      .filter((n) => n.template === BACK_IN_STOCK && n.data?.stock_alert_id)
      .map((n) => [n.id, String(n.data!.stock_alert_id)]),
  );
  if (!alertOf.size) return new Set();
  const alerts = await container
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listStockAlerts(
      { id: [...new Set(alertOf.values())] },
      { select: ["id", "variant_id"], take: alertOf.size },
    );
  const variants = [...new Set(alerts.map((a) => a.variant_id))];
  const units = variants.length ? await availableQuantities(container, variants) : new Map();
  const gone = new Set(alerts.filter((a) => !(units.get(a.variant_id) > 0)).map((a) => a.id));
  return new Set([...alertOf].filter(([, alert]) => gone.has(alert)).map(([id]) => id));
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

/** A worker that dies lets go of the lock after this many seconds; a live one keeps renewing it. */
const LOCK_EXPIRE_S = 60;

/** One run at a time across all workers: a second one leaves the work to the first. */
export default async function job(container: MedusaContainer) {
  let started = false;
  const run = async (signal?: AbortSignal) => {
    started = true;
    await retryFailedEmails(container, new Date(), signal);
    if (signal?.aborted) return; // the lock was lost: another worker may have it
    await sweepStockAlerts(container);
    await sweepPriceAlerts(container);
  };
  try {
    await container
      .resolve(Modules.LOCKING)
      .execute("retry-failed-emails", run, { timeout: 1, expire: LOCK_EXPIRE_S });
  } catch (err) {
    if (started) throw err;
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[email] retry run skipped, the lock was not free: ${(err as Error).message}`);
  }
}

export const config = { name: "retry-failed-emails", schedule: "*/10 * * * *" };
