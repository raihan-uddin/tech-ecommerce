import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import { confirmedEmails, emailConfirmation, sendableAlerts } from "./email-confirmation";
import { stoppedEmails } from "./email-opt-out";
import { digest, hit, unhit } from "./rate-limit";
import { revalidateWaitingCount } from "./waiting-count";

/**
 * The rules for price and stock alert emails (issue 1718). Anyone can type an address into the
 * public forms, so per address and day at most `NEW_GUEST_ALERTS_PER_DAY` alerts are taken and
 * `ALERT_EMAILS_PER_DAY` emails are sent, and every email carries a link that stops them all.
 * A day is 24 hours from the first one. The counters are the rate limiter's (hashed addresses).
 */
export const NEW_GUEST_ALERTS_PER_DAY = 10;
export const ALERT_EMAILS_PER_DAY = 3;
const DAY_SECONDS = 86_400;
/**
 * The address in a counter's key, without a "+tag": name+1@ and name@ are usually one inbox. Only
 * for counting; the stop list and the emails use the address as typed.
 */
const inbox = (email: string) => digest(email.replace(/^([^@+]+)\+[^@]*@/, "$1@"));

/**
 * Whether a guest's new alert is kept. The caller answers the shopper the same either way: not
 * when the address stopped alert emails, nor after its new alerts for the day.
 */
export async function guestAlertAllowed(scope: MedusaContainer, email: string): Promise<boolean> {
  if ((await stoppedEmails(scope, [email], "alerts")).has(email)) return false;
  const n = await hit(`rl:alert-new:to:${inbox(email)}`, DAY_SECONDS);
  return n <= NEW_GUEST_ALERTS_PER_DAY;
}

/**
 * Whose alert a sign-up is and where it goes: a signed-in customer's to the account's own email,
 * whatever was typed; without one on the account, the typed address waits until it is there.
 */
export async function alertOwner(scope: MedusaContainer, customerId: string | null, typed: string) {
  const own = customerId ? (await emailConfirmation(scope, customerId)).email : null;
  return { customer_id: customerId, email: own?.trim().toLowerCase() || typed };
}

type Alert = { id: string; customer_id?: string | null; email: string };

/**
 * Which of these waiting alerts may be emailed now; the others stay `active` for a later run:
 * - an account's alert goes to the account's email, once that is confirmed (issue 1588). An
 *   alert that still names another address (typed earlier, or the account's email changed) takes
 *   over the account's;
 * - nothing goes to an address that stopped alert emails. When that cannot be read, none is sent.
 */
export async function alertsToSend<T extends Alert>(
  scope: MedusaContainer,
  kind: "stock" | "price",
  alerts: T[],
): Promise<T[]> {
  const accounts = await confirmedEmails(scope, alerts);
  const sendable = alerts.flatMap((a) => {
    const email = a.customer_id ? accounts.get(a.customer_id) : a.email;
    return email ? [{ ...a, email }] : [];
  });
  if (!sendable.length) return [];
  let stopped: Set<string>;
  try {
    stopped = await stoppedEmails(
      scope,
      sendable.map((a) => a.email),
      "alerts",
    );
  } catch (err) {
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[demand] ${sendable.length} ${kind} alert(s) wait: ${(err as Error).message}`);
    return [];
  }
  const allowed = sendable.filter((a) => !stopped.has(a.email));
  const before = new Map(alerts.map((a) => [a.id, a.email]));
  const moved = allowed.filter((a) => before.get(a.id) !== a.email);
  const demand = scope.resolve<DemandModuleService>(DEMAND_MODULE);
  for (const { id, email } of moved) {
    const change = { selector: { id, status: "active" as const }, data: { email } };
    await (kind === "stock" ? demand.updateStockAlerts(change) : demand.updatePriceAlerts(change));
  }
  return allowed;
}

export const isUniqueViolation = (e: unknown) =>
  /unique|duplicate|already exists/i.test(String((e as Error)?.message ?? ""));

type Kind = "stock" | "price";

/** The `sending` alert `id` and the ones claimed with it for one email (same product, address). */
async function sharedEmail(scope: MedusaContainer, kind: Kind, id: string) {
  const demand = scope.resolve<DemandModuleService>(DEMAND_MODULE);
  const list = (where: object) => {
    const select = ["id", "variant_id", "product_id", "customer_id", "email"];
    const filter = { status: "sending" as const, ...where };
    return kind === "stock"
      ? demand.listStockAlerts(filter, { select })
      : demand.listPriceAlerts(filter, { select });
  };
  const [alert] = await list({ id });
  if (!alert) return null;
  const { variant_id, email } = alert;
  return { alert, others: await list({ id: { $ne: id }, variant_id, email }) };
}

async function setSending(
  scope: MedusaContainer,
  kind: Kind,
  id: string,
  status: "active" | "cancelled",
) {
  const demand = scope.resolve<DemandModuleService>(DEMAND_MODULE);
  const change = { selector: { id, status: "sending" as const }, data: { status } };
  await (kind === "stock" ? demand.updateStockAlerts(change) : demand.updatePriceAlerts(change));
}

/**
 * Alerts that shared an email which is not theirs any more wait again, so that a later sweep
 * sends them their own. One whose person signed up again meanwhile is cancelled: the newer
 * sign-up waits in its place.
 */
async function waitAgain(
  scope: MedusaContainer,
  kind: Kind,
  alerts: { id: string; product_id: string }[],
) {
  for (const { id } of alerts) {
    await setSending(scope, kind, id, "active").catch((err: unknown) => {
      if (!isUniqueViolation(err)) throw err;
      return setSending(scope, kind, id, "cancelled");
    });
  }
  if (kind === "stock" && alerts.length) {
    await revalidateWaitingCount(
      scope,
      alerts.map((a) => a.product_id),
    );
  }
}

/**
 * Asked by every try to send the queued email of alert `id` to `to`: "stopped" once the address
 * stopped alert emails, "moved" when it is no longer the confirmed one of the account the alert
 * belongs to. First, an account's alert that only shares this email and whose address moved
 * leaves it: what happens to an email for the old address must not end that alert. Throws when
 * something cannot be read: the email is then tried again at its next step. "moved" comes first:
 * a stop by the old address says nothing about an account that left it (issue 1852).
 */
export async function alertEmailState(
  scope: MedusaContainer,
  kind: Kind,
  id: string,
  to: string,
): Promise<"send" | "stopped" | "moved"> {
  const shared = await sharedEmail(scope, kind, id);
  // A settled or deleted alert is for the message to refuse, as before.
  const all = shared ? [shared.alert, ...shared.others] : [];
  const here = await sendableAlerts(
    scope,
    all.map((a) => ({ ...a, email: to })),
  );
  const stays = new Set(here.map((a) => a.id));
  if (shared) {
    await waitAgain(
      scope,
      kind,
      shared.others.filter((a) => !stays.has(a.id)),
    );
  }
  if (shared && !stays.has(id)) return "moved";
  return (await stoppedEmails(scope, [to], "alerts")).size ? "stopped" : "send";
}

type Trx = {
  raw(sql: string, bindings?: unknown[]): Promise<{ rows: { email?: string | null }[] }>;
};
type Pg = { transaction<T>(fn: (trx: Trx) => Promise<T>): Promise<T> };
/**
 * Each kind's table, id prefix and own columns (what the person asked for), and whether staff
 * asked for the alert's email once more (only a stock alert can be re-armed).
 */
const TABLES = {
  stock: {
    table: "stock_alert",
    prefix: "salert",
    own: "phone",
    rearmed: "old.rearm_count > 0",
  },
  price: { table: "price_alert", prefix: "palert", own: "target_amount", rearmed: "false" },
} as const;

/**
 * An account's `sending` alert whose email went to an address the account no longer has: the
 * alert ends, and a new one waits in its place at the account's address (issue 1852). A new row,
 * because the old id is used up: it is in the email's idempotency key and in the stop link of
 * an email that may have arrived. It keeps `created_at`, its place in the queue. A sweep then
 * decides over it like over any other: price, stock, a confirmed address and the stop list.
 * No new row when the account has no address (erased, deleted) or signed up again meanwhile and
 * that newer alert waits, was sent (unless staff re-armed this one), or was cancelled at the
 * account's address. A cancellation there is the person's own or a stop of that address; a newer
 * alert that ended only because the address changed has another one and does not count.
 * Known limit: a newer alert that the person cancelled at the old address, before the change, does
 * not count either, so the older one still moves.
 */
async function moveToAccount(scope: MedusaContainer, kind: Kind, id: string, customerId: string) {
  const { table, prefix, own, rearmed } = TABLES[kind];
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  await pg.transaction(async (trx) => {
    // The customer first, like an erase (lib/personal-data.ts), so that the two take turns.
    const { rows: accounts } = await trx.raw(
      `select lower(email) as email from customer where id = ? and deleted_at is null for update`,
      [customerId],
    );
    const { rows: ended } = await trx.raw(
      `update ${table} set status = 'cancelled', updated_at = now()
        where id = ? and customer_id = ? and status = 'sending' and deleted_at is null returning id`,
      [id, customerId],
    );
    const email = accounts[0]?.email;
    if (!ended.length || !email) return;
    await trx.raw(
      `insert into ${table} (id, variant_id, product_id, customer_id, locale, ${own}, created_at, email)
       select ?, variant_id, product_id, customer_id, locale, ${own}, created_at, ?
         from ${table} old where id = ? and not exists (
           select 1 from ${table} n
            where n.customer_id = old.customer_id and n.variant_id = old.variant_id
              and n.created_at > old.created_at and n.deleted_at is null
              and (n.status in ('active', 'sending')
                or (n.status = 'notified' and not (${rearmed}))
                or (n.status = 'cancelled' and lower(n.email) = ?)))
       on conflict do nothing`,
      [generateEntityId(undefined, prefix), email, id, email],
    );
  });
}

/**
 * The `sending` alert `id` whose email may no longer go to its address ("moved") moves to its
 * account's. The ones claimed with it (e.g. a guest who really uses that address) wait again, or
 * end when that address stopped alert emails. Last the alert itself, so that after a failed write
 * the retry finds it and does the rest.
 */
export async function moveAlert(scope: MedusaContainer, kind: Kind, id: string) {
  const shared = await sharedEmail(scope, kind, id);
  if (!shared?.alert.customer_id) return;
  const { alert, others } = shared;
  if (others.length && (await stoppedEmails(scope, [alert.email], "alerts")).size) {
    for (const other of others) await setSending(scope, kind, other.id, "cancelled");
  } else {
    await waitAgain(scope, kind, others);
  }
  await moveToAccount(scope, kind, id, alert.customer_id!);
  if (kind === "stock") await revalidateWaitingCount(scope, [alert.product_id]);
}

type Grouped = { variant_id: string; email: string };
/** Alerts of one address on one product go out as one email (issue 1095). */
const groupOf = (a: Grouped) => `${a.variant_id}\u0000${a.email}`;
const sentKey = (email: string) => `rl:alert-email:to:${inbox(email)}`;

/**
 * The alerts whose email still fits in their address's day, counted here: call it only for
 * alerts that are claimed next, and `giveBack` what another run claimed first.
 */
export async function withinDailyLimit<T extends Grouped>(alerts: T[]): Promise<T[]> {
  const fits = new Map<string, boolean>();
  for (const a of alerts) {
    if (fits.has(groupOf(a))) continue;
    const ok = (await hit(sentKey(a.email), DAY_SECONDS)) <= ALERT_EMAILS_PER_DAY;
    if (!ok) await unhit(sentKey(a.email));
    fits.set(groupOf(a), ok);
  }
  return alerts.filter((a) => fits.get(groupOf(a)));
}

export async function giveBack(counted: Grouped[], claimed: Grouped[]) {
  const taken = new Set(claimed.map(groupOf));
  for (const a of counted) {
    if (taken.has(groupOf(a))) continue;
    taken.add(groupOf(a));
    await unhit(sentKey(a.email));
  }
}
