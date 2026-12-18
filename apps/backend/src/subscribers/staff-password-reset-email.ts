import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { sendStaffPasswordReset, type PasswordResetEvent } from "../lib/staff/password-reset-email";

/**
 * The admin's "Forgot password" (core emits auth.password_reset and sends nothing itself).
 * Staff accounts only; customers reset through /auth/customer/phonepass/reset-password.
 */
export default async function staffPasswordResetEmail({
  event: { data },
  container,
}: SubscriberArgs<PasswordResetEvent>) {
  try {
    await sendStaffPasswordReset(container, data);
  } catch (e) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`staff password reset email failed: ${(e as Error).name}`);
  }
}

export const config: SubscriberConfig = { event: "auth.password_reset" };
