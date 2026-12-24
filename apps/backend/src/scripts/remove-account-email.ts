import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { removeAccountEmail } from "../lib/customer-credentials";

/**
 * `medusa exec ./src/scripts/remove-account-email.js <customer id>` (issue 2000,
 * docs/runbooks/admin-access.md): the customer says they did not add the email on their account.
 * Takes the email, its password and a connected Google login off, and signs out every device.
 * Safe to repeat.
 */
export default async function removeAccountEmailScript({ container, args }: ExecArgs) {
  const id = args[0];
  if (!id?.startsWith("cus_")) throw new Error("Give the customer id (cus_...)");
  await removeAccountEmail(container, id);
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .info(`${id}: the email is off, the old password no longer works, all devices are signed out`);
}
