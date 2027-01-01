import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { orderAlertRecipients, queueEmail } from "../lib/email/order-emails";
import { STAFF_ALERTS_STOPPED, STAFF_SETTINGS_CHANGED } from "../lib/email/templates";
import { activeOwnerIds } from "../lib/rbac/owners";
import { changedBetween, removedAddresses, without } from "../lib/settings-notice";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Several saves make one email: it waits for a pause this long after the last save … */
export const QUIET_MS = 5 * MINUTE_MS;
/** … but not longer than this after the first. */
export const MAX_WAIT_MS = 15 * MINUTE_MS;
/** And an Owner gets the next one at the earliest this long after the last. */
export const GAP_MS = 30 * MINUTE_MS;

type Sent = { to: string; created_at: string | Date; data?: unknown };

/** These emails of the last day, newest first, whether they have gone out yet or not. */
async function sentToday(container: MedusaContainer, template: string, now: Date) {
  const notifications = container.resolve(Modules.NOTIFICATION);
  return (await notifications.listNotifications(
    // `template` is a real column but missing from FilterableNotificationProps.
    {
      channel: "email",
      template,
      created_at: { $gte: new Date(+now - DAY_MS).toISOString() },
    } as Parameters<typeof notifications.listNotifications>[0],
    { take: 1000, order: { created_at: "DESC" } },
  )) as unknown as Sent[];
}
const lastTo = (sent: Sent[], to: string) =>
  sent.find((s) => s.to.toLowerCase() === to.toLowerCase());

/**
 * One email to every active Owner about the changed settings (lib/settings-notice.ts), and one to
 * an address that was taken off the order alert list. On its own, after the save: whatever goes
 * wrong here or at the email service, the save is done. The last email to an address says how far
 * it was told (`data.until`), at most a day back; `retry-failed-emails` repeats a failed one.
 * Returns how many emails were queued.
 */
export async function sendSettingsNotices(container: MedusaContainer, now = new Date()) {
  let queued = 0;
  // Whole minutes, one back: a save that is being written right now is for the next run.
  const until = new Date(Math.floor(+now / MINUTE_MS) * MINUTE_MS - MINUTE_MS);
  const yesterday = new Date(+now - DAY_MS);

  const ids = await activeOwnerIds(container);
  const owners = ids.length
    ? await container
        .resolve(Modules.USER)
        .listUsers({ id: ids }, { select: ["id", "email"], take: ids.length })
    : [];
  const told = await sentToday(container, STAFF_SETTINGS_CHANGED, now);
  for (const { email: to } of owners) {
    const last = lastTo(told, to);
    if (last && +now - +new Date(last.created_at) < GAP_MS) continue;
    const toldUntil = (last?.data as { until?: string } | undefined)?.until;
    const since = toldUntil ? new Date(toldUntil) : yesterday;
    const times = (await changedBetween(container, since, now)).map((r) => ({
      first: +new Date(r.first),
      last: +new Date(r.last),
    }));
    if (!times.length) continue;
    const first = Math.min(...times.map((t) => t.first));
    const quiet = +now - Math.max(...times.map((t) => t.last)) >= QUIET_MS;
    if (first >= +until || (!quiet && +now - first < MAX_WAIT_MS)) continue;
    await queueEmail(container, {
      to,
      template: STAFF_SETTINGS_CHANGED,
      ref: { since: since.toISOString(), until: until.toISOString() },
      idempotency_key: `${STAFF_SETTINGS_CHANGED}:${until.toISOString()}:${to.toLowerCase()}`,
      trigger: "settings-notice",
    });
    queued++;
  }

  // At most one a day to one address. An address that is back on the list is not told.
  const removed = await removedAddresses(container, yesterday, new Date(+now - QUIET_MS));
  if (removed.length) {
    const stopped = await sentToday(container, STAFF_ALERTS_STOPPED, now);
    const off = without(
      removed.map((r) => r.to),
      await orderAlertRecipients(container),
    );
    for (const { to, entry_id } of removed) {
      if (!off.includes(to) || lastTo(stopped, to)) continue;
      await queueEmail(container, {
        to,
        template: STAFF_ALERTS_STOPPED,
        ref: { entry_id },
        idempotency_key: `${STAFF_ALERTS_STOPPED}:${entry_id}:${to.toLowerCase()}`,
        trigger: "settings-notice",
      });
      queued++;
    }
  }
  return queued;
}

/** A worker that dies lets go of the lock after this many seconds; a live one keeps renewing it. */
const LOCK_EXPIRE_S = 60;

/** One run at a time across all workers: a second one leaves the work to the first. */
export default async function job(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  let started = false;
  const run = async () => {
    started = true;
    const n = await sendSettingsNotices(container);
    if (n) logger.info(`[settings] ${n} email(s) about changed settings queued`);
  };
  try {
    await container
      .resolve(Modules.LOCKING)
      .execute("settings-notice", run, { timeout: 1, expire: LOCK_EXPIRE_S });
  } catch (err) {
    const { message } = err as Error;
    if (started) logger.error(`[settings] email about changed settings failed: ${message}`);
    else logger.info(`[settings] notice run skipped, the lock was not free: ${message}`);
  }
}

export const config = { name: "settings-notice", schedule: "2-57/5 * * * *" };
