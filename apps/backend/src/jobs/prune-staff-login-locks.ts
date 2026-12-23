import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { pgOf, pruneLocks } from "../lib/staff/login-lockout";

/**
 * Deletes failed staff sign-in counts (`staff_login_lock`, issue 288) that ended more than a day
 * ago. Rows are kept per account and network, also for addresses with no account.
 */
export default async function pruneStaffLoginLocksJob(container: MedusaContainer) {
  try {
    await pruneLocks(pgOf(container));
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[staff login] prune failed: ${(err as Error).message}`);
  }
}

// 03:50 Asia/Dhaka (21:50 UTC); the servers run in UTC.
export const config = { name: "prune-staff-login-locks", schedule: "50 21 * * *" };
