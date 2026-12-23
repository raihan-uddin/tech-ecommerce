import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { getAuthContextFromJwtToken } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";

/**
 * Ending a staff member's sessions (offboarding, issue 290). Switching an account off sets
 * `staff_security.sessions_revoked_at`; a cookie session or bearer token issued before it is
 * refused from then on, also after the account is switched on again.
 *
 * - Bearer token: its `iat` (whole seconds) against the revoke time rounded down to seconds.
 * - Cookie session: the same check on the token it was made from, and the sign-in time written
 *   into the session when it was made (`staff_signed_in_at`, ms), against the revoke time.
 *
 * Both are strict (`<`). The revoke time is stamped as the start of the next second
 * (`sessionsRevokedStamp`), so a token issued in the second of the switch-off is refused too.
 *
 * While the account is switched off, /auth/* drops its credentials whatever their age: nothing
 * can be refreshed or turned into a session then (the admin API answers 403 anyway).
 */

type Ctx = { actor_id?: string; actor_type?: string; iat?: unknown };
export type StaffSession = { auth_context?: Ctx; staff_signed_in_at?: unknown };

/**
 * Whether a staff login predates `revokedAt`. Pass `session` only when the login came from the
 * cookie session; a session with no recorded sign-in time is refused once a revoke exists.
 */
export function issuedBeforeRevoke(
  revokedAt: Date | null | undefined,
  ctx: Ctx,
  session?: StaffSession,
): boolean {
  if (!revokedAt) return false;
  const at = revokedAt.getTime();
  if (typeof ctx.iat !== "number" || ctx.iat < Math.floor(at / 1000)) return true;
  if (!session) return false;
  const signedInAt = session.staff_signed_in_at;
  return typeof signedInAt !== "number" || signedInAt < at;
}

/** For /auth/*: the account is switched off, or the login predates its revoke time. */
async function unusable(req: MedusaRequest, ctx: Ctx, session?: StaffSession) {
  if (ctx.actor_type !== "user" || !ctx.actor_id) return false;
  const [security] = await req.scope
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .listStaffSecurities(
      { user_id: ctx.actor_id },
      { select: ["disabled", "sessions_revoked_at"] },
    );
  return !!security?.disabled || issuedBeforeRevoke(security?.sessions_revoked_at, ctx, session);
}

/**
 * /auth/*: a revoked staff session or token, or any of a switched-off account, is dropped before
 * Medusa reads it, so it cannot be traded for a new one (POST /auth/token/refresh, POST /auth/session) and the routes that need a
 * login answer 401. Dropped, not refused, so the sign-in form still works with the old cookie.
 * Also writes the sign-in time into a staff session when it is made (POST /auth/session).
 */
export async function staffSessionRevocation(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const session = (req as unknown as { session?: StaffSession }).session;
  if (session?.auth_context && (await unusable(req, session.auth_context, session))) {
    delete session.auth_context;
    delete session.staff_signed_in_at;
  }
  if (req.headers.authorization) {
    const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
    const ctx = getAuthContextFromJwtToken(
      req.headers.authorization,
      http.jwtSecret!,
      ["bearer"],
      ["user"],
      http.jwtPublicKey,
      http.jwtVerifyOptions ?? http.jwtOptions,
    ) as Ctx | null;
    if (ctx && (await unusable(req, ctx))) {
      delete req.headers.authorization;
    } else if (ctx && session && req.method === "POST" && isSessionPath(req)) {
      session.staff_signed_in_at = Date.now();
    }
  }
  next();
}

function isSessionPath(req: MedusaRequest) {
  const path = (req.originalUrl ?? req.url).split("?")[0]!;
  return path.replace(/\/+$/, "").toLowerCase() === "/auth/session";
}
