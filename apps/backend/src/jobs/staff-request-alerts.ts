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
 * from a package: one email per run at most, however many came in. The last such email says how
 * far staff were told (`data.until`), whether or not it has gone out yet: a failed one is retried
 * by `retry-failed-emails`. Returns how many requests are announced.
 */
export async function announceProductRequests(container: MedusaContainer, now = new Date()) {
  const recipients = await orderAlertRecipients(container);
  if (!recipients.length) return 0;
  const notifications = container.resolve(Modules.NOTIFICATION);
  const [last] = await notifications.listNotifications(
    // `template` is a real column but missing from FilterableNotificationProps.
    { channel: "email", template: STAFF_PRODUCT_REQUESTS } as Parameters<
      typeof notifications.listNotifications
    >[0],
    { take: 1, order: { created_at: "DESC" } },
  );
  const told = (last?.data as { until?: string } | null)?.until;
  const oldest = new Date(now.getTime() - WINDOW_MS).toISOString();
  const since = told && told > oldest ? told : oldest;
  // Whole minutes, one back: a request being saved right now is counted by the next run.
  const until = new Date(
    Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS - MINUTE_MS,
  ).toISOString();
  if (until <= since) return 0;
  const [, count] = await container
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listAndCountProductRequests(requestsBetween(since, until), { select: ["id"], take: 1 });
  if (!count) return 0;
  await Promise.all(
    recipients.map((to) =>
      queueEmail(container, {
        to,
        template: STAFF_PRODUCT_REQUESTS,
        ref: { since, until },
        idempotency_key: `${STAFF_PRODUCT_REQUESTS}:${until}:${to.toLowerCase()}`,
        trigger: "staff-request-alerts",
      }),
    ),
  );
  return count;
}

export default async function job(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const n = await announceProductRequests(container);
    if (n) logger.info(`[demand] ${n} new product request(s) announced to staff`);
  } catch (err) {
    logger.error(`[demand] product request email failed: ${(err as Error).message}`);
  }
}

// Every 10 minutes, between the runs of retry-failed-emails.
export const config = { name: "staff-request-alerts", schedule: "5-59/10 * * * *" };
