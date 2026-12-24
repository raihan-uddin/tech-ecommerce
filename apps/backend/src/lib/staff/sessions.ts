import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { getAuthContextFromJwtToken } from "@medusajs/framework/http";
import {
  ContainerRegistrationKeys,
  generateEntityId,
  generateJwtToken,
} from "@medusajs/framework/utils";
import { recordAuditWithRetry } from "../audit/record";
import { pgOf, type Pg } from "./login-lockout";
import { beforeAnswer, staffClock, staffLoginSettings } from "./login-settings";

/**
 * Staff session limits (issue 288): 30 minutes idle, 10 hours from the sign-in (the setting
 * `staff_login`), for the admin's cookie session and for bearer tokens alike.
 *
 * A refreshed token has a new `iat`, so neither time can live in the token. Every sign-in gets a
 * row in `staff_session` and its id travels as the `sid` claim: in the token, in every token
 * refreshed from it, and in the cookie session made from it (core copies the token's claims).
 * The row holds the sign-in time, which nothing moves, and the last-seen time.
 *
 * - Last seen is written at most once a minute for a session (`TOUCH_MS`), not on every request.
 * - No `sid`, no row, a row of another user, or an ended row: refused (fail closed). Logins from
 *   before this release have no `sid`: everyone signs in once more.
 * - A bearer token is itself good for the idle time only, counted from its `iat`: an API client
 *   refreshes it (POST /auth/token/refresh) to go on, which keeps the same session.
 * - The first request that finds a session over a limit ends it and writes `auth.session_expired`
 *   to the activity log, once. Signing out ends it too.
 * - /auth/*: a login that cannot be used is dropped before Medusa reads it, so it cannot be
 *   refreshed or turned into a cookie session.
 * - This is checked next to the revoke stamp of issue 290 (`issuedBeforeRevoke`): either refuses.
 */

export const TOUCH_MS = 60_000;

export type SessionCtx = { actor_id?: string; actor_type?: string; iat?: unknown; sid?: unknown };
export type SessionProblem = "missing" | "ended" | "absolute" | "idle" | "stale";

/** A new session for a staff member who just signed in; returns its id (the `sid` claim). */
export async function startSession(pg: Pg, userId: string, now: number): Promise<string> {
  const id = generateEntityId(undefined, "ssess");
  const at = new Date(now);
  await pg.raw(
    `insert into staff_session (id, user_id, signed_in_at, last_seen_at) values (?, ?, ?, ?)`,
    [id, userId, at, at],
  );
  return id;
}

/** Ends a session. True when this call ended it (so the caller records it once). */
export async function endSession(pg: Pg, id: string, reason: string, now: number) {
  const { rows } = await pg.raw(
    `update staff_session set ended_at = ?, end_reason = ?, updated_at = ?
      where id = ? and ended_at is null returning id`,
    [new Date(now), reason, new Date(now), id],
  );
  return rows.length > 0;
}

/**
 * Why this staff login cannot be used, or null when it can. `bearer`: the login is a bearer
 * token (not the cookie session). `active`: the request counts as the person being there, so
 * last seen moves; the admin's own background polling does not.
 */
export async function sessionProblem(
  req: MedusaRequest,
  ctx: SessionCtx,
  { bearer, active = true }: { bearer: boolean; active?: boolean },
): Promise<SessionProblem | null> {
  if (typeof ctx.sid !== "string" || !ctx.actor_id) return "missing";
  const pg = pgOf(req.scope);
  const [{ rows }, rules] = await Promise.all([
    pg.raw(
      `select user_id, signed_in_at, last_seen_at, ended_at from staff_session
        where id = ? and deleted_at is null`,
      [ctx.sid],
    ),
    staffLoginSettings(req.scope),
  ]);
  const row = rows[0] as
    { user_id: string; signed_in_at: Date; last_seen_at: Date; ended_at: Date | null } | undefined;
  if (!row || row.user_id !== ctx.actor_id) return "missing";
  if (row.ended_at) return "ended";

  const now = staffClock.now();
  const idleMs = rules.idle_minutes * 60_000;
  const signedIn = row.signed_in_at.getTime();
  const lastSeen = row.last_seen_at.getTime();
  const over =
    now - signedIn >= rules.absolute_hours * 3600_000
      ? "absolute"
      : now - lastSeen >= idleMs
        ? "idle"
        : null;
  if (over) {
    if (await endSession(pg, ctx.sid, over, now)) {
      await recordAuditWithRetry(req.scope, {
        // No client address or browser: a row of the activity log can never be deleted.
        actor: { user_id: ctx.actor_id, role: null, ip: null, user_agent: null },
        action: "auth.session_expired",
        entity_type: "user",
        entity_id: ctx.actor_id,
        after: {
          reason: over,
          signed_in_at: row.signed_in_at.toISOString(),
          last_seen_at: row.last_seen_at.toISOString(),
        },
      });
    }
    return over;
  }
  if (bearer && (typeof ctx.iat !== "number" || now - ctx.iat * 1000 >= idleMs)) return "stale";
  if (active && now - lastSeen >= TOUCH_MS) {
    await pg.raw(
      `update staff_session set last_seen_at = ?, updated_at = ?
        where id = ? and ended_at is null and last_seen_at < ?`,
      [new Date(now), new Date(now), ctx.sid, new Date(now)],
    );
  }
  return null;
}

/** Sessions that began more than two days ago are over whatever the settings say (10 h at most). */
export async function pruneSessions(pg: Pg, now = Date.now()) {
  await pg.raw(`delete from staff_session where signed_in_at < ?`, [new Date(now - 48 * 3600_000)]);
}

const pathOf = (req: MedusaRequest) =>
  (req.originalUrl ?? req.url).split("?")[0]!.replace(/\/+$/, "").toLowerCase();

const isStaff = (ctx: SessionCtx | null | undefined): ctx is SessionCtx =>
  ctx?.actor_type === "user" && !!ctx.actor_id;

/**
 * /auth/*, after `staffSessionRevocation`. Drops a staff login whose session is over, missing or
 * not its own; ends the session on sign-out; and gives every staff token Medusa answers with its
 * `sid`: the session of the login it was refreshed from (POST /auth/token/refresh), a new session
 * for every other way of signing in.
 */
export async function staffSessions(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
  const verified = (header: string) =>
    getAuthContextFromJwtToken(
      header,
      http.jwtSecret!,
      ["bearer"],
      ["user"],
      http.jwtPublicKey,
      http.jwtVerifyOptions ?? http.jwtOptions,
    ) as SessionCtx | null;
  const path = pathOf(req);
  const session = (req as unknown as { session?: { auth_context?: SessionCtx } }).session;

  // Medusa reads the cookie session first, then the bearer token; so does this.
  let current: SessionCtx | undefined;
  const cookie = session?.auth_context;
  if (session && isStaff(cookie)) {
    if (req.method === "DELETE" && path === "/auth/session") {
      // Signing out: the session is over for its tokens too. Medusa then destroys the cookie.
      if (typeof cookie.sid === "string") {
        await endSession(pgOf(req.scope), cookie.sid, "signed_out", staffClock.now());
      }
    } else if (await sessionProblem(req, cookie, { bearer: false })) {
      delete session.auth_context;
    } else {
      current = cookie;
    }
  }
  const bearer = req.headers.authorization ? verified(req.headers.authorization) : null;
  if (isStaff(bearer)) {
    if (await sessionProblem(req, bearer, { bearer: true })) delete req.headers.authorization;
    else current ??= bearer;
  }

  beforeAnswer(res, async (body) => {
    const token = (body as { token?: unknown } | null)?.token;
    if (typeof token !== "string" || res.statusCode >= 400) return body;
    const minted = verified(`Bearer ${token}`);
    if (!isStaff(minted)) return body;
    const now = staffClock.now();
    const refreshed =
      path === "/auth/token/refresh" && current && current.actor_id === minted.actor_id
        ? (current.sid as string)
        : null;
    const sid = refreshed ?? (await startSession(pgOf(req.scope), minted.actor_id!, now));
    // Signed again as Medusa signs it, with the session id; the registered claims are set anew.
    const claims: Record<string, unknown> = { ...minted, sid, iat: Math.floor(now / 1000) };
    for (const claim of ["exp", "nbf", "aud", "iss", "sub", "jti"]) delete claims[claim];
    return {
      ...(body as object),
      token: generateJwtToken(claims, {
        secret: http.jwtSecret,
        expiresIn: http.jwtExpiresIn,
        jwtOptions: http.jwtOptions,
      }),
    };
  });
  next();
}
