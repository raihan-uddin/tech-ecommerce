import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { getAuthContextFromJwtToken } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

/**
 * Signing a customer out everywhere (issue 789). Core Medusa only checks a token against the
 * provider's "credentials updated" time when the token is refreshed, so an old token kept working
 * until it expired (a day). This middleware checks every customer request on /store: a token (or
 * session) issued before the latest `password_updated_at` / `sessions_revoked_at` of its login is
 * refused with 401.
 *
 * The times are cached per login for `CACHE_MS`; a change made in this process clears its entry
 * at once (`forgetRevocation`), another backend process sees it within `CACHE_MS`.
 */

export const SESSIONS_REVOKED_AT = "sessions_revoked_at";
const CACHE_MS = 30_000;
const CACHE_MAX = 5_000;
const cache = new Map<string, { at: number; until: number | null }>();

type Pg = { raw(sql: string, bindings: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };

/** The later of a provider identity's password change and its "signed out everywhere" times. */
export function credentialsTime(meta: Record<string, unknown> | null | undefined): number | null {
  let latest: number | null = null;
  for (const key of ["password_updated_at", SESSIONS_REVOKED_AT]) {
    const v = meta?.[key];
    const t = typeof v === "string" ? Date.parse(v) : NaN;
    if (Number.isFinite(t) && (latest === null || t > latest)) latest = t;
  }
  return latest;
}

/** The latest credentials time of a login (auth identity), in ms; null when never changed. */
export async function revokedBefore(
  scope: MedusaContainer,
  authIdentityId: string,
): Promise<number | null> {
  const now = Date.now();
  const hit = cache.get(authIdentityId);
  if (hit && hit.at > now - CACHE_MS) return hit.until;
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const { rows } = await pg.raw(
    `select provider_metadata from provider_identity
      where auth_identity_id = ? and deleted_at is null`,
    [authIdentityId],
  );
  let until: number | null = null;
  for (const r of rows) {
    const t = credentialsTime(r.provider_metadata as Record<string, unknown> | null);
    if (t !== null && (until === null || t > until)) until = t;
  }
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(authIdentityId, { at: now, until });
  return until;
}

/** Drops cached times, so a change made here applies to the next request at once. */
export function forgetRevocation(authIdentityIds: string[]) {
  for (const id of authIdentityIds) cache.delete(id);
}

/** Whether a token issued at `iat` (seconds) predates the login's latest credentials change. */
export function isRevoked(iat: unknown, revokedAtMs: number | null): boolean {
  if (revokedAtMs === null) return false;
  return typeof iat !== "number" || iat < Math.floor(revokedAtMs / 1000);
}

type Ctx = { actor_type?: string; auth_identity_id?: string; iat?: unknown };

/** /store/*: refuses a customer token or session issued before the login's latest change. */
export async function rejectRevokedCustomerSession(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const contexts: Ctx[] = [];
  const session = (req as unknown as { session?: { auth_context?: Ctx } }).session?.auth_context;
  if (session) contexts.push(session);
  if (req.headers.authorization) {
    const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
    const fromJwt = getAuthContextFromJwtToken(
      req.headers.authorization,
      http.jwtSecret!,
      ["bearer"],
      ["customer"],
      http.jwtPublicKey,
      http.jwtVerifyOptions ?? http.jwtOptions,
    ) as Ctx | null;
    if (fromJwt) contexts.push(fromJwt);
  }
  for (const ctx of contexts) {
    if (ctx.actor_type !== "customer" || !ctx.auth_identity_id) continue;
    if (isRevoked(ctx.iat, await revokedBefore(req.scope, ctx.auth_identity_id))) {
      res.status(401).json({ type: "unauthorized", message: "Unauthorized" });
      return;
    }
  }
  next();
}
