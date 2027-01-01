import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { getAuthContextFromJwtToken } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { PHONEPASS, RESET_UNFINISHED } from "../modules/auth-phonepass/policy";

/**
 * Signing a customer out everywhere (issue 789). Core Medusa only checks a token against the
 * provider's "credentials updated" time when the token is refreshed, so an old token kept working
 * until it expired (a day). This middleware checks every customer request on /store: a token (or
 * session) issued before the latest `password_updated_at` / `sessions_revoked_at` of its login, or
 * whose login no longer exists, is dropped, and the request continues as a guest.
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

/**
 * The latest credentials time of a login (auth identity), in ms; null when never changed. Infinity
 * when the login no longer exists (the customer's data was erased): every session of it has ended.
 * Also Infinity for a customer's Google login while a password reset of that customer is still to
 * be finished (`RESET_UNFINISHED`). A time that was cached just before that reset is used for up
 * to `CACHE_MS` (30 seconds) more.
 */
export async function revokedBefore(
  scope: MedusaContainer,
  authIdentityId: string,
): Promise<number | null> {
  const now = Date.now();
  const hit = cache.get(authIdentityId);
  if (hit && hit.at > now - CACHE_MS) return hit.until;
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const { rows } = await pg.raw(
    `select provider, provider_metadata from provider_identity
      where auth_identity_id = ? and deleted_at is null`,
    [authIdentityId],
  );
  let until: number | null = rows.length ? null : Infinity;
  for (const r of rows) {
    const t = credentialsTime(r.provider_metadata as Record<string, unknown> | null);
    if (t !== null && (until === null || t > until)) until = t;
  }
  if (rows.some((r) => r.provider !== PHONEPASS) && (await resetUnfinished(pg, authIdentityId))) {
    until = Infinity;
  }
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(authIdentityId, { at: now, until });
  return until;
}

/** Whether the customer of this login has a password login whose reset is still to be finished. */
async function resetUnfinished(pg: Pg, authIdentityId: string) {
  const { rows } = await pg.raw(
    `select 1
       from auth_identity own
       join auth_identity a on a.app_metadata->>'customer_id' = own.app_metadata->>'customer_id'
       join provider_identity p on p.auth_identity_id = a.id
      where own.id = ? and p.provider = ? and a.deleted_at is null and p.deleted_at is null
        and p.provider_metadata->>'${RESET_UNFINISHED}' = 'true'
      limit 1`,
    [authIdentityId, PHONEPASS],
  );
  return rows.length > 0;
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
type WithSession = { session?: { auth_context?: Ctx }; auth_context?: Ctx };

/**
 * /store/*: a customer token or session issued before the login's latest change is dropped, so
 * the request goes on as a guest (security review of PR 1528, M2): the signed-out device keeps its
 * cart and guest checkout, and the customer routes answer 401 as for anyone signed out. Core has
 * read the token before this runs, so what it found (`auth_context`) goes too: the cart routes
 * read it as it is, and would go on as the customer.
 */
export async function rejectRevokedCustomerSession(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const holder = req as unknown as WithSession;
  const session = holder.session?.auth_context;
  if (session && (await revoked(req, session))) {
    delete holder.session!.auth_context;
    delete holder.auth_context;
  }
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
    if (fromJwt && (await revoked(req, fromJwt))) {
      delete req.headers.authorization;
      delete holder.auth_context;
    }
  }
  next();
}

async function revoked(req: MedusaRequest, ctx: Ctx) {
  if (ctx.actor_type !== "customer" || !ctx.auth_identity_id) return false;
  return isRevoked(ctx.iat, await revokedBefore(req.scope, ctx.auth_identity_id));
}

/**
 * POST /auth/token/refresh: a customer token issued before the login's latest change is refused
 * (401), whatever its provider. Core checks this only through the provider's own time, and a
 * provider that is not set up (Google without its keys) has none (issue 1557).
 */
export async function refuseRevokedRefresh(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (req.headers.authorization) {
    const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
    const ctx = getAuthContextFromJwtToken(
      req.headers.authorization,
      http.jwtSecret!,
      ["bearer"],
      ["customer"],
      http.jwtPublicKey,
      http.jwtVerifyOptions ?? http.jwtOptions,
    ) as Ctx | null;
    if (ctx && (await revoked(req, ctx))) {
      res.status(401).json({ type: "unauthorized", message: "Unauthorized" });
      return;
    }
  }
  next();
}
