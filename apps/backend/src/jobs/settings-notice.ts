import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { WENT_OUT } from "../lib/email/interrupted";
import {
  EMAIL_RETRY_WINDOW_MS,
  MAX_EMAIL_ATTEMPTS,
  orderAlertRecipients,
  queueEmail,
} from "../lib/email/order-emails";
import {
  STAFF_ALERTS_STOPPED,
  STAFF_OWNER_ENDED,
  STAFF_SETTINGS_CHANGED,
} from "../lib/email/templates";
import { endedOwners } from "../lib/rbac/owner-ended";
import { activeOwnerIds } from "../lib/rbac/owners";
import { changedBetween, removedAddresses, without } from "../lib/settings-notice";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Several saves make one email: it waits for a pause this long after the last save … */
export const QUIET_MS = 5 * MINUTE_MS;
/** … but not longer than this after the first. */
export const MAX_WAIT_MS = 15 * MINUTE_MS;
/** And an Owner gets the next one at the earliest this long after the last. */
export const GAP_MS = 30 * MINUTE_MS;

/** With email off or in test mode nobody is told; this far back they hear of it afterwards. */
const MONTH_MS = 30 * DAY_MS;

type Told = {
  /** The last time an email to this address was tried. */
  tried: Date;
  /** The last one that really went out, and how far that was (`data.until`). */
  sent: Date | null;
  until: string | null;
  /** The last one before a change to the email connector had all that was saved until then. */
  coming: string | null;
  /** A failed one that `retry-failed-emails` still has. */
  waiting: boolean;
};

/** What was sent from this template in the last 30 days, by address. */
async function toldBefore(container: MedusaContainer, template: string, now: Date) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    raw(sql: string, bindings: unknown[]): Promise<{ rows: (Told & { to: string })[] }>;
  };
  const { rows } = await pg.raw(
    `select lower("to") as "to", max(created_at) as tried,
            max(created_at) filter (where went_out) as sent,
            max(data->>'until') filter (where went_out) as until,
            max(data->'coming'->>'at') filter (where went_out) as coming,
            bool_or(status <> 'success' and created_at > ?
                    and coalesce((data->>'_attempts')::int, 1) < ?) as waiting
       from (select *, ${WENT_OUT} as went_out
               from notification
              where channel = 'email' and template = ? and created_at >= ?
                and deleted_at is null) n
      group by 1`,
    [
      new Date(+now - EMAIL_RETRY_WINDOW_MS),
      MAX_EMAIL_ATTEMPTS,
      template,
      new Date(+now - MONTH_MS),
    ],
  );
  return new Map(rows.map((r) => [r.to, r]));
}

async function isQueued(container: MedusaContainer, idempotency_key: string) {
  const [stored] = await container
    .resolve(Modules.NOTIFICATION)
    // A real column that is missing from FilterableNotificationProps.
    .listNotifications({ idempotency_key } as object, { take: 1 });
  return !!stored;
}

/** Whether an email really reaches people now: the connector is set up, and not in test mode. */
async function emailIsOn(container: MedusaContainer) {
  const config = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("email");
  return config?.values.mode === "live";
}

async function ownersOf(container: MedusaContainer) {
  const ids = await activeOwnerIds(container);
  return ids.length
    ? await container
        .resolve(Modules.USER)
        .listUsers({ id: ids }, { select: ["id", "email", "created_at"], take: ids.length })
    : [];
}

/** Whole minutes, one back: a save that is being written right now is for the next run. */
const untilOf = (now: Date) =>
  new Date(Math.floor(+now / MINUTE_MS) * MINUTE_MS - MINUTE_MS).toISOString();
/** A save of the email connector waits at most this long for the email about it. */
const BEFORE_MS = 5000;

/**
 * Right before a change to the email connector (`connectorChanges` in lib/connector-changes.ts) is
 * saved, the Owners hear of it over the connection as it is now, with all they were not told yet.
 * The same kind of change by the same person makes one email in half an hour, and one more when the
 * Owners have not heard of another setting yet. Never throws, and the
 * save goes on after BEFORE_MS whatever happens. The job tells them again after the save: the
 * connection as it was may have been failing.
 */
export async function tellOwnersBefore(
  container: MedusaContainer,
  changes: string[],
  by: string | null,
  now = new Date(),
) {
  if (!changes.length) return;
  const tell = async () => {
    if (!(await emailIsOn(container))) return;
    const told = await toldBefore(container, STAFF_SETTINGS_CHANGED, now);
    const turn = Math.floor(+now / GAP_MS);
    // At most seven emails in half an hour: with a weightier change, the details make no other one.
    const weighty = changes.filter((c) => !c.endsWith(":details"));
    const kind = (weighty.length ? weighty : changes).join();
    const keyOf = (what: string, to: string) =>
      `${STAFF_SETTINGS_CHANGED}:${what}:${by}:${turn}:${to.toLowerCase()}`;
    await Promise.all(
      (await ownersOf(container)).map(async ({ email: to }) => {
        const last = told.get(to.toLowerCase());
        const since = last?.until ?? new Date(+now - MONTH_MS).toISOString();
        const more =
          (await isQueued(container, keyOf(kind, to))) &&
          (
            await changedBetween(
              container,
              new Date(Math.max(+new Date(since), +new Date(last?.coming ?? 0))),
              now,
            )
          ).some((r) => !r.part.startsWith("email:"));
        await queueEmail(container, {
          to,
          template: STAFF_SETTINGS_CHANGED,
          ref: {
            since,
            until: untilOf(now),
            coming: { by, at: now.toISOString(), changes },
          },
          idempotency_key: keyOf(more ? "more" : kind, to),
          trigger: "settings-notice",
        });
      }),
    );
  };
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    tell().catch((err: Error) =>
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`[settings] email before the change not sent: ${err.message}`),
    ),
    new Promise((resolve) => (timer = setTimeout(resolve, BEFORE_MS))),
  ]);
  clearTimeout(timer);
}

/**
 * One email to every active Owner about the changed settings (lib/settings-notice.ts), and one to
 * an address that was taken off the order alert list or to an Owner whose access ended. On its own,
 * after the save: whatever goes wrong here or at the email service, the save is done. The last
 * email that really went out to an address says how far it was told (`data.until`), at most 30
 * days back; `retry-failed-emails` repeats a failed one. While email is off nothing is queued.
 * Returns how many were queued.
 */
export async function sendSettingsNotices(container: MedusaContainer, now = new Date()) {
  if (!(await emailIsOn(container))) return 0;
  let queued = 0;
  const until = untilOf(now);
  const monthAgo = new Date(+now - MONTH_MS);

  const owners = await ownersOf(container);
  const told = await toldBefore(container, STAFF_SETTINGS_CHANGED, now);
  for (const { email: to } of owners) {
    const last = told.get(to.toLowerCase());
    if (last && (last.waiting || +now - +new Date(last.tried) < GAP_MS)) continue;
    const since = last?.until ? new Date(last.until) : monthAgo;
    const times = (await changedBetween(container, since, now)).map((r) => ({
      first: +new Date(r.first),
      last: +new Date(r.last),
    }));
    if (!times.length) continue;
    const first = Math.min(...times.map((t) => t.first));
    const quiet = +now - Math.max(...times.map((t) => t.last)) >= QUIET_MS;
    if (first >= +new Date(until) || (!quiet && +now - first < MAX_WAIT_MS)) continue;
    await queueEmail(container, {
      to,
      template: STAFF_SETTINGS_CHANGED,
      ref: { since: since.toISOString(), until },
      idempotency_key: `${STAFF_SETTINGS_CHANGED}:${until}:${to.toLowerCase()}`,
      trigger: "settings-notice",
    });
    queued++;
  }

  // The list as it was when the Owners last got an email, and a day ago if that is earlier, and
  // now. At most one a day to one address. An address that is back on the list is not told.
  const lastTold = Math.max(
    +monthAgo,
    ...[...told.values()].map((t) => (t.until ? +new Date(t.until) : 0)),
  );
  const since = new Date(Math.min(+now - DAY_MS, lastTold));
  const removed = new Map<string, { to: string; entry_id: string }>();
  for (const start of new Set([+since, lastTold])) {
    const end = new Date(+now - QUIET_MS);
    for (const r of await removedAddresses(container, new Date(start), end)) {
      removed.set(r.to.toLowerCase(), r);
    }
  }
  if (removed.size) {
    const stopped = await toldBefore(container, STAFF_ALERTS_STOPPED, now);
    const off = without(
      [...removed.values()].map((r) => r.to),
      await orderAlertRecipients(container),
    );
    for (const { to, entry_id } of removed.values()) {
      const last = stopped.get(to.toLowerCase());
      if (!off.includes(to) || (last && +now - +new Date(last.tried) < DAY_MS)) continue;
      if (last?.sent && new Date(last.sent) > since) continue;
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

  // Somebody who was an Owner: at most one a day too, and not when they are an Owner again.
  const ended = (await endedOwners(container, monthAgo)).filter(
    (e) => !owners.some((o) => o.id === e.user_id),
  );
  if (ended.length) {
    const before = await toldBefore(container, STAFF_OWNER_ENDED, now);
    const users = await container
      .resolve(Modules.USER)
      .listUsers(
        { id: ended.map((e) => e.user_id) },
        { select: ["id", "email"], take: ended.length, withDeleted: true },
      );
    for (const { id, user_id, action, created_at } of ended) {
      const to = users.find((u) => u.id === user_id)?.email;
      // Not when the address is that of an Owner whose account is older than this. An account made
      // afterwards with the same address does not count: the person still hears of it.
      const isOwner = owners.some(
        (o) =>
          o.email.toLowerCase() === to?.toLowerCase() &&
          new Date(o.created_at) < new Date(created_at),
      );
      if (!to || isOwner) continue;
      const last = before.get(to.toLowerCase());
      if (last && +now - +new Date(last.tried) < DAY_MS) continue;
      if (last?.sent && new Date(last.sent) > new Date(created_at)) continue;
      await queueEmail(container, {
        to,
        template: STAFF_OWNER_ENDED,
        ref: { user_id, how: action === "role.change" ? "role" : "off" },
        idempotency_key: `${STAFF_OWNER_ENDED}:${id}`,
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
