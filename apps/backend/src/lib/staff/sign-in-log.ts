import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys, generateEntityId, Modules } from "@medusajs/framework/utils";
import { hit } from "../rate-limit";
import { pgOf, type Pg } from "./login-lockout";
import { beforeAnswer, staffClock } from "./login-settings";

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
 * Anyone can cause these two, so at most `SIGN_IN_LOG_HOURLY_CAP` rows of each are written in a
 * clock hour, for the whole shop and alike for staff and unknown addresses. Counted apart, so a
 * flood of one does not hide the other. The other actions need a right password, a reset link or
 * a lock, and are always written.
 */
const CAPPED: SignInAction[] = ["auth.login_failed", "auth.password_reset_requested"];
export const SIGN_IN_LOG_HOURLY_CAP = 100;
/** One row per kind and hour says how many were left out (`detail`: "auth.login_failed 12"). */
export const LEFT_OUT = "auth.entries_left_out";

/** Counts a capped entry. True when it is over the cap: it is then only counted in the hour's row. */
async function overCap(req: MedusaRequest, action: SignInAction) {
  const hour = new Date(staffClock.now()).toISOString().slice(0, 13); // UTC, 2026-12-24T11
  const n = await hit(`rl:staff-sign-in-log:${action}:${hour}`, 3600);
  if (n <= SIGN_IN_LOG_HOURLY_CAP) return false;
  const first = `${action} 1`;
  const { rows } = await pgOf(req.scope).raw(
    `insert into staff_sign_in_log as l (id, action, detail) values (?, ?, ?)
     on conflict (id) do update
       set detail = split_part(l.detail, ' ', 1) || ' ' ||
                    (split_part(l.detail, ' ', 2)::bigint + 1),
           updated_at = now()
     returning detail`,
    [`ssil_left_out_${action}_${hour}`, LEFT_OUT, first],
  );
  if (rows[0]?.detail === first) {
    req.scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(
        `[staff login] more than ${SIGN_IN_LOG_HOURLY_CAP} ${action} entries this hour ` +
          `(${hour} UTC): the rest are only counted`,
      );
  }
  return true;
}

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
    if (CAPPED.includes(action) && (await overCap(req, action))) return;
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

/**
 * POST /auth/mfa/challenges/:id/verify, the second step of a staff sign-in. A code that worked is
 * logged as `auth.login`, a refused one (wrong, or too late) as `auth.login_failed`, both with
 * the detail `two_factor`. Never the code. Customers are not logged.
 */
export function staffTwoFactorLog(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  beforeAnswer(res, async (body) => {
    const worked = res.statusCode === 200;
    const refused = (body as { type?: unknown } | null)?.type === "not_allowed";
    // Set by core for this route; the token of a pending sign-in names the login, not the user.
    const auth = (req as AuthenticatedMedusaRequest).auth_context;
    if (!(worked || refused) || auth?.actor_type !== "user") return body;
    const [login] = await req.scope
      .resolve(Modules.AUTH)
      .listAuthIdentities({ id: [auth.auth_identity_id] }, { select: ["id", "app_metadata"] });
    const userId = login?.app_metadata?.user_id;
    if (typeof userId === "string") {
      await recordSignIn(req, worked ? "auth.login" : "auth.login_failed", {
        userId,
        detail: "two_factor",
      });
    }
    return body;
  });
  next();
}

/** Rows deleted per statement, so one run never holds a long lock. */
export const SIGN_IN_LOG_PRUNE_BATCH = 500;

/** Deletes rows older than `SIGN_IN_LOG_DAYS`, in batches. Returns how many. */
export async function pruneSignInLog(pg: Pg, now = Date.now(), batch = SIGN_IN_LOG_PRUNE_BATCH) {
  const cutoff = new Date(now - SIGN_IN_LOG_DAYS * 24 * 3600_000);
  let deleted = 0;
  for (;;) {
    // `deleted_at is null` lets it use the index on created_at, which is partial.
    const { rows } = await pg.raw(
      `delete from staff_sign_in_log
        where id in (
          select id from staff_sign_in_log
           where created_at < ? and deleted_at is null
           order by created_at
           limit ?
             for update skip locked)
       returning id`,
      [cutoff, batch],
    );
    deleted += rows.length;
    if (rows.length < batch) return deleted;
  }
}
