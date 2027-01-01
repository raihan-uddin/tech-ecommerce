import "server-only";
import { cookies, headers } from "next/headers";
import { forward } from "./admin-api.ts";
import { medusaOrigin } from "./medusa-auth.ts";
import { clientIp } from "./request.ts";
import { SESSION_COOKIE } from "./session-cookie.ts";
import { isSessionToken } from "./token.ts";

/**
 * Home reads its numbers on the server (issue 2360, slice 5): the page asks the API with the
 * staff token, as the pass-through does, and only the counts reach the browser. No order, name or
 * phone number of these answers is sent on. The API's RBAC still answers for the role: a refused
 * or failed read is null, and its tile says so.
 */
export async function readAdmin<T>(path: `/admin/${string}`): Promise<T | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || !isSessionToken(token)) return null;
  const origin = medusaOrigin(process.env.MEDUSA_BACKEND_URL);
  if (!origin) return null;
  const [pathname, query = ""] = path.split("?");
  const result = await forward(
    fetch,
    origin,
    token,
    { method: "GET", path: pathname!, search: query ? `?${query}` : "", contentType: null },
    null,
    clientIp(await headers()),
  );
  return result.status === 200 && result.body ? (result.body as T) : null;
}
