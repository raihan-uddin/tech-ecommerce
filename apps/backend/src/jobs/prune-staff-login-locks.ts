import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { pgOf, pruneLocks } from "../lib/staff/login-lockout";
import { pruneSessions } from "../lib/staff/sessions";
import { pruneSignInLog } from "../lib/staff/sign-in-log";

/**
 * Deletes failed staff sign-in counts (`staff_login_lock`, issue 288) that ended more than a day
 * ago (rows are kept per account and network, also for addresses with no account), and staff
 * sessions (`staff_session`) that began more than two days ago, and sign-in log rows
 * (`staff_sign_in_log`) older than 180 days.
 */
export default async function pruneStaffLoginLocksJob(container: MedusaContainer) {
  try {
    await pruneLocks(pgOf(container));
    await pruneSessions(pgOf(container));
    await pruneSignInLog(pgOf(container));
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[staff login] prune failed: ${(err as Error).message}`);
  }
}

// 03:50 Asia/Dhaka (21:50 UTC); the servers run in UTC.
export const config = { name: "prune-staff-login-locks", schedule: "50 21 * * *" };
