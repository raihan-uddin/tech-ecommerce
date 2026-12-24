import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { pgOf, pruneLocks } from "../lib/staff/login-lockout";
import { prunePasswordHistory } from "../lib/staff/password-policy";
import { pruneSessions } from "../lib/staff/sessions";
import { pruneSignInLog } from "../lib/staff/sign-in-log";

/**
 * Daily clean-up of the staff sign-in tables (issue 288). Each runs on its own: one that fails is
 * logged and does not stop the others.
 * - `staff_login_lock`: failed sign-in counts that ended more than a day ago (rows are kept per
 *   account and network, also for addresses with no account);
 * - `staff_password_history`: rows older than 30 days of logins that are no current staff member's;
 * - `staff_session`: sessions that began more than two days ago;
 * - `staff_sign_in_log`: rows older than 180 days.
 */
const PRUNES: [string, (container: MedusaContainer) => Promise<unknown>][] = [
  ["staff_login_lock", (c) => pruneLocks(pgOf(c))],
  ["staff_password_history", (c) => prunePasswordHistory(c)],
  ["staff_session", (c) => pruneSessions(pgOf(c))],
  ["staff_sign_in_log", (c) => pruneSignInLog(pgOf(c))],
];

export default async function pruneStaffLoginLocksJob(container: MedusaContainer) {
  for (const [table, prune] of PRUNES) {
    try {
      await prune(container);
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`[staff login] prune of ${table} failed: ${(err as Error).message}`);
    }
  }
}

// 03:50 Asia/Dhaka (21:50 UTC); the servers run in UTC.
export const config = { name: "prune-staff-login-locks", schedule: "50 21 * * *" };
