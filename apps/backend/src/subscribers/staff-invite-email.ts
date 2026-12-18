import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { sendStaffInviteEmail } from "../lib/staff/invite-email";

/**
 * Email the accept link when staff are invited or an invite is sent again (Roles & staff →
 * Invite / Resend). Core emits these events but sends nothing itself. Never logs the token.
 */
export default async function staffInviteEmail({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  try {
    await sendStaffInviteEmail(container, data.id);
  } catch (e) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`staff invite email failed: ${(e as Error).name}`);
  }
}

export const config: SubscriberConfig = { event: ["invite.created", "invite.resent"] };
