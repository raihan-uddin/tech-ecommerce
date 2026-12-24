import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { sendableAlerts } from "../lib/email-confirmation";
import { queueEmail } from "../lib/email/order-emails";
import { PRICE_DROP } from "../lib/email/templates";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import { PRICE_DROPPED } from "../workflows/demand/price-alerts";

/**
 * A price alert was handed over for sending (issue 905): queue its price-drop email, the same
 * way as the back-in-stock email (Brevo provider, one email per alert, retried by
 * `retry-failed-emails`). The provider settles the alert: `notified` or, after the last retry,
 * `failed`.
 */
export default async function demandPriceDropEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  // Checked again here: the customer can change a waiting alert's address (issue 1588) between
  // the hand-over's check and now, and an account's alert goes only to its confirmed address.
  const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
  const [alert] = await demand.listPriceAlerts({ id: data.id, status: "sending" }, { take: 1 });
  if (!alert) return;
  if (!(await sendableAlerts(container, [alert])).length) {
    // It waits again, with the rows claimed with it (same product and address). No event here:
    // the next price change or sweep hands over the ones that may be sent.
    await demand.updatePriceAlerts({
      selector: { variant_id: alert.variant_id, email: alert.email, status: "sending" },
      data: { status: "active" },
    });
    return;
  }
  await queueEmail(container, {
    to: alert.email,
    template: PRICE_DROP,
    ref: { price_alert_id: alert.id, locale: alert.locale === "bn" ? "bn" : "en" },
    // One email per alert: an alert is handed over once.
    idempotency_key: `${PRICE_DROP}:${alert.id}`,
    trigger: name,
  });
}

export const config: SubscriberConfig = { event: PRICE_DROPPED };
