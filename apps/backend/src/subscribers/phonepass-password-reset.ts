import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { PASSWORD_RESET_EVENT } from "../lib/phonepass";

export const RESET_TEMPLATE = "customer-password-reset";

/**
 * Emails the reset link of a phonepass account (#213) through the notification module's email
 * provider (Brevo, #487/#688). Until that provider is installed this only logs that no email
 * went out. The storefront page `/account/reset-password` posts the token to
 * POST /auth/customer/phonepass/update.
 */
export default async function phonepassPasswordReset({
  event,
  container,
}: SubscriberArgs<{ customer_id: string; token: string }>) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const base = process.env.STOREFRONT_URL;
  if (!container.hasRegistration(Modules.NOTIFICATION) || !base) {
    logger.warn("phonepass reset: no email provider or STOREFRONT_URL configured; no email sent");
    return;
  }
  const customer = await container
    .resolve(Modules.CUSTOMER)
    .retrieveCustomer(event.data.customer_id, { select: ["email"] });
  if (!customer.email) return;
  const url = new URL("/account/reset-password", base);
  url.searchParams.set("token", event.data.token);
  await container.resolve(Modules.NOTIFICATION).createNotifications({
    to: customer.email,
    channel: "email",
    template: RESET_TEMPLATE,
    data: { customer_id: event.data.customer_id, reset_url: url.toString() },
  });
}

export const config: SubscriberConfig = { event: PASSWORD_RESET_EVENT };
