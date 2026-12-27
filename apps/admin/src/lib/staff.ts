import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { loadPermissions, medusaOrigin, type StaffPermissions } from "./medusa-auth.ts";
import { clientIp } from "./request.ts";
import { SESSION_COOKIE } from "./session-cookie.ts";
import { isSessionToken } from "./token.ts";

export type StaffRead =
  | { kind: "ok"; permissions: StaffPermissions }
  | { kind: "anonymous" }
  | { kind: "gone" }
  | { kind: "down" };

/**
 * The page's check. The proxy has already refreshed a stale token when it could. The
 * layout and the page both ask: `cache` makes that one question to the API per request.
 */
export const readStaff = cache(async (): Promise<StaffRead> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || !isSessionToken(token)) return { kind: "anonymous" };
  const origin = medusaOrigin(process.env.MEDUSA_BACKEND_URL);
  if (!origin) return { kind: "down" };
  const me = await loadPermissions(fetch, origin, token, clientIp(await headers()));
  if (!me.ok) return me.gone ? { kind: "gone" } : { kind: "down" };
  return { kind: "ok", permissions: me.permissions };
});
