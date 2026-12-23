import type { MedusaRequest } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils";
import { pgOf, type Pg } from "./login-lockout";

/**
 * The staff sign-in log (issue 288), table `staff_sign_in_log`: `auth.login`,
 * `auth.login_failed`, `auth.lockout`, `auth.password_reset_requested`,
 * `auth.password_reset_completed`, `auth.session_expired`.
 *
 * Its own table, not the activity log (`audit_entry`): that one is append-only, hash-chained and
 * kept for ever, and the app's database role cannot delete from it. These rows hold the client
 * address and browser of anyone who submits the admin sign-in or "Forgot password" form, so they
 * are deleted after `SIGN_IN_LOG_DAYS` (lead decision, 24 Dec 2026). Never a password, a link, a
 * token or an email address: the staff user id, else the keyed hash of the address typed.
 */
export const SIGN_IN_LOG_DAYS = 180;

export type SignInAction =
  | "auth.login"
  | "auth.login_failed"
  | "auth.lockout"
  | "auth.password_reset_requested"
  | "auth.password_reset_completed"
  | "auth.session_expired";

/**
 * Writes one row. A failure is logged (no values) and never fails the request: the answer to a
 * sign-in must not depend on whether the log could be written.
 */
export async function recordSignIn(
  req: MedusaRequest,
  action: SignInAction,
  who: { userId: string | null; emailHash?: string | null; detail?: string | null },
) {
  try {
    await pgOf(req.scope).raw(
      `insert into staff_sign_in_log (id, action, user_id, email_hash, detail, ip, user_agent)
       values (?, ?, ?, ?, ?, ?, ?)`,
      [
        generateEntityId(undefined, "ssil"),
        action,
        who.userId,
        who.userId ? null : (who.emailHash ?? null),
        who.detail ?? null,
        req.ip ?? null,
        req.get("user-agent")?.slice(0, 300) ?? null,
      ],
    );
  } catch (err) {
    req.scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[staff login] sign-in log write failed (${action}): ${(err as Error).name}`);
  }
}

/** Deletes rows older than `SIGN_IN_LOG_DAYS`. Returns how many. */
export async function pruneSignInLog(pg: Pg, now = Date.now()) {
  const { rows } = await pg.raw(`delete from staff_sign_in_log where created_at < ? returning id`, [
    new Date(now - SIGN_IN_LOG_DAYS * 24 * 3600_000),
  ]);
  return rows.length;
}
