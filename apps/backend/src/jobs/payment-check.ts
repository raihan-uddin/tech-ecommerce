import { createHash } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { orderAlertRecipients, queueEmail } from "../lib/email/order-emails";
import { STAFF_PAYMENT_CHECKS } from "../lib/email/templates";
import { checkPayments } from "../lib/payments/check-payments";
import { markEmailed, toEmail } from "../lib/payments/payment-checks";
import { checkRedis } from "../lib/redis-check";

/** Payments named in one email; the rest follows with the next run. */
const MAX_LISTED = 10;

/**
 * One email per run and address about the payments that need staff. Marked after it is queued: a
 * server that stops in between tells them again under the same key, so it is sent once. Without an
 * address they are marked too: the list on the order queue shows them.
 */
export async function emailPaymentChecks(container: MedusaContainer) {
  const ids = (await toEmail(MAX_LISTED)).map((row) => row.id);
  if (!ids.length) return;
  const key = createHash("sha256").update(ids.join()).digest("hex").slice(0, 32);
  for (const to of await orderAlertRecipients(container)) {
    await queueEmail(container, {
      to,
      template: STAFF_PAYMENT_CHECKS,
      ref: { check_ids: ids },
      idempotency_key: `${STAFF_PAYMENT_CHECKS}:${key}:${to.toLowerCase()}`,
      trigger: "payment.check",
    });
  }
  await markEmailed(ids);
}

/** Asks the gateways about every payment that was started (issue 521). */
export default async function job(container: MedusaContainer) {
  // The cart's lock lives in Redis: without it an order and "refund needed" could both be made.
  if ((await checkRedis()) === "down") return;
  try {
    await checkPayments(container);
  } finally {
    await emailPaymentChecks(container);
  }
}

export const config = { name: "payment-check", schedule: "*/5 * * * *" };
