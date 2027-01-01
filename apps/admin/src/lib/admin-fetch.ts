import { ApiError } from "./api-state.ts";
import { loginPath } from "./paths.ts";

/**
 * Every R1 screen reads and writes `/admin/*` through this, and so through the pass-through
 * (`/api/admin/*`). Writes are JSON. A 401 means the session has ended: the pass-through has
 * dropped the cookie, and the page goes to the sign-in page.
 */
export async function adminFetch<T>(
  path: `/admin/${string}`,
  init?: { method?: "GET" | "POST" | "DELETE"; body?: unknown },
): Promise<T> {
  const method = init?.method ?? "GET";
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers:
        method === "POST"
          ? { accept: "application/json", "content-type": "application/json" }
          : { accept: "application/json" },
      body: method === "POST" ? JSON.stringify(init?.body ?? {}) : undefined,
    });
  } catch {
    throw new ApiError(503);
  }
  if (res.status === 401) {
    window.location.assign(sessionEndedPath(window.location.pathname + window.location.search));
    throw new ApiError(401);
  }
  if (res.status === 400) throw new ApiError(400, await messageOf(res));
  if (res.status === 409) throw new ApiError(409, null, await codeOf(res));
  if (!res.ok) throw new ApiError(res.status);
  if (res.status === 204) return null as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError(503);
  }
}

async function codeOf(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { code?: unknown } | null;
    return typeof body?.code === "string" && body.code.length <= 60 ? body.code : null;
  } catch {
    return null;
  }
}

async function messageOf(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { message?: unknown } | null;
    return typeof body?.message === "string" ? body.message : null;
  } catch {
    return null;
  }
}

/** The sign-in page with "Your session has ended", coming back here afterwards. */
export function sessionEndedPath(current: string): string {
  const target = loginPath(current);
  return `${target}${target.includes("?") ? "&" : "?"}error=expired`;
}
