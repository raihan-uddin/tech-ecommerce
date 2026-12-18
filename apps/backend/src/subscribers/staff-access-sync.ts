import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { queueAccessSync } from "../lib/staff/cf-access";

/**
 * Keep the Cloudflare Access staff group in step with staff accounts and invites (owner,
 * 18 Dec). Does nothing until the Cloudflare Access connector is saved. Switching an account
 * off or on is synced from those routes (they emit no event).
 */
export default async function staffAccessSync({ container }: SubscriberArgs<unknown>) {
  queueAccessSync(container);
}

export const config: SubscriberConfig = {
  event: [
    "invite.created",
    "invite.resent",
    "invite.deleted",
    "invite.accepted",
    "user.created",
    "user.updated",
    "user.deleted",
  ],
};
