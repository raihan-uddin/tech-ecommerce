import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { queueEmail } from "../lib/email/order-emails";
import { sendableAlerts } from "../lib/email-confirmation";
import { backInStockKey } from "../lib/email/back-in-stock";
import { BACK_IN_STOCK } from "../lib/email/templates";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import { DEMAND_EVENTS } from "../workflows/demand/store-demand";

/**
 * "Notify me" alerts were handed over for sending (#496): queue their back-in-stock emails, the
 * same way as the order emails (Brevo provider, one email per alert, retried by
 * `retry-failed-emails`). The provider settles each alert: `notified` or, after the last retry,
 * `failed`. The ids come in sign-up order and are sent one after another, so the emails keep
 * that order (issue 857). An event from before issue 857 carries one `id`.
 */
export default async function demandBackInStockEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ ids?: string[]; id?: string }>) {
  const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
  for (const id of data.ids ?? (data.id ? [data.id] : [])) {
    // One failed lookup must not drop the rest of the queue: that alert stays `sending`, and the
    // sweep puts it back in the queue (issue 857).
    try {
      // Checked again here: the customer can change a waiting alert's address (issue 1588) between
      // the hand-over's check and now, and an account's alert goes only to its confirmed address.
      const [alert] = await sendableAlerts(
        container,
        await demand.listStockAlerts({ id, status: "sending" }, { take: 1 }),
      );
      if (!alert) continue;
      await queueEmail(container, {
        to: alert.email,
        template: BACK_IN_STOCK,
        ref: { stock_alert_id: alert.id, locale: alert.locale === "bn" ? "bn" : "en" },
        idempotency_key: backInStockKey(alert),
        trigger: name,
      });
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`[demand] back-in-stock email for ${id} not queued: ${(err as Error).message}`);
    }
  }
}

export const config: SubscriberConfig = { event: DEMAND_EVENTS.backInStock };
