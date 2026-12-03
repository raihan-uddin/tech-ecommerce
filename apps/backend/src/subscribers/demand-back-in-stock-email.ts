import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { queueEmail } from "../lib/email/order-emails";
import { BACK_IN_STOCK } from "../lib/email/templates";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import { DEMAND_EVENTS } from "../workflows/demand/store-demand";

/**
 * A "notify me" alert was handed over for sending (#496): queue its back-in-stock email, the
 * same way as the order emails (Brevo provider, one email per alert, retried by
 * `retry-failed-emails`). The provider settles the alert: `notified` or, after the last retry,
 * `failed`.
 */
export default async function demandBackInStockEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  const [alert] = await container
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listStockAlerts({ id: data.id, status: "sending" }, { take: 1 });
  if (!alert) return;
  await queueEmail(container, {
    to: alert.email,
    template: BACK_IN_STOCK,
    ref: { stock_alert_id: alert.id, locale: alert.locale === "bn" ? "bn" : "en" },
    idempotency_key: `${BACK_IN_STOCK}:${alert.id}`,
    trigger: name,
  });
}

export const config: SubscriberConfig = { event: DEMAND_EVENTS.backInStock };
