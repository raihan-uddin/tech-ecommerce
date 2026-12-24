import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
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
 * something cannot be read: the email is then tried again at its next step.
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
  if ((await stoppedEmails(scope, [to], "alerts")).size) return "stopped";
  return !shared || stays.has(id) ? "send" : "moved";
}

/**
 * Ends the `sending` alert `id` whose email may no longer go to its address ("moved"): only this
 * one is cancelled. The ones claimed with it (e.g. a guest who really uses that address) wait
 * again. Last, so that after a failed write the retry finds this one and does the rest.
 */
export async function cancelMovedAlert(scope: MedusaContainer, kind: Kind, id: string) {
  const shared = await sharedEmail(scope, kind, id);
  if (!shared) return;
  await waitAgain(scope, kind, shared.others);
  await setSending(scope, kind, id, "cancelled");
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
