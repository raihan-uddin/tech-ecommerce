import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { orderAlertRecipients, queueEmail } from "../lib/email/order-emails";
import { requestsBetween } from "../lib/email/staff-request-emails";
import { STAFF_PRODUCT_REQUESTS } from "../lib/email/templates";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";

const MINUTE_MS = 60 * 1000;
/** Requests older than this are not announced: the first run ever, or after a long stop. */
const WINDOW_MS = 24 * 60 * MINUTE_MS;

/**
 * Tells the order-alert recipients about new product requests (issue 1831), from the form or
 * from a package: one email per address and run at most, however many came in. The last such email
 * to an address says how far that address was told (`data.until`), whether or not it has gone out
 * yet: a failed one is retried by `retry-failed-emails`. Returns how many requests are announced.
 */
export async function announceProductRequests(container: MedusaContainer, now = new Date()) {
  // Whole minutes, one back: a request being saved right now is counted by the next run.
  const until = new Date(
    Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS - MINUTE_MS,
  ).toISOString();
  const oldest = new Date(now.getTime() - WINDOW_MS).toISOString();
  let announced = 0;
  for (const to of await orderAlertRecipients(container)) {
    const told = await toldUntil(container, to);
    const since = told && told > oldest ? told : oldest;
    if (until <= since) continue;
    const [, count] = await container
      .resolve<DemandModuleService>(DEMAND_MODULE)
      .listAndCountProductRequests(requestsBetween(since, until), { select: ["id"], take: 1 });
    if (!count) continue;
    await queueEmail(container, {
      to,
      template: STAFF_PRODUCT_REQUESTS,
      ref: { since, until },
      idempotency_key: `${STAFF_PRODUCT_REQUESTS}:${until}:${to.toLowerCase()}`,
      trigger: "staff-request-alerts",
    });
    announced = Math.max(announced, count);
  }
  return announced;
}

/** Up to when this address was told; a new address: undefined. */
async function toldUntil(container: MedusaContainer, to: string): Promise<string | undefined> {
  const notifications = container.resolve(Modules.NOTIFICATION);
  const [last] = await notifications.listNotifications(
    // `template` is a real column but missing from FilterableNotificationProps.
    { channel: "email", template: STAFF_PRODUCT_REQUESTS, to } as Parameters<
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
    const n = await announceProductRequests(container);
    if (n) logger.info(`[demand] ${n} new product request(s) announced to staff`);
  };
  try {
    await container
      .resolve(Modules.LOCKING)
      .execute("staff-request-alerts", run, { timeout: 1, expire: LOCK_EXPIRE_S });
  } catch (err) {
    const { message } = err as Error;
    if (started) logger.error(`[demand] product request email failed: ${message}`);
    else logger.info(`[demand] product request run skipped, the lock was not free: ${message}`);
  }
}

// Every 30 minutes, so a busy day cannot use up Brevo's free 300 emails; between the runs of
// retry-failed-emails.
export const config = { name: "staff-request-alerts", schedule: "5,35 * * * *" };
