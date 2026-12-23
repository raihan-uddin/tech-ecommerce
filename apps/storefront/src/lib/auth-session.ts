import "server-only";
import { cookies } from "next/headers";
import { waitMinutes } from "./auth.ts";
import { AUTH_COOKIE, backendClientHeaders } from "./backend-headers.ts";
import { CART_COOKIE } from "./cart.ts";
import { serverEnv } from "./env.ts";
import { SIGNED_IN_COOKIE } from "./signed-in.ts";
import {
  AUTH_EVENT_COOKIE,
  authEventValue,
  type AuthEventName,
  type AuthMethod,
} from "./analytics.ts";

// The customer session shared by the sign-in server actions (lib/actions/auth.ts) and the Google
// sign-in route handlers (#920): backend calls with the shopper's IP and the session cookies.
// Not a "use server" file, so none of this can be called from the browser.

/** The backend's customer JWT lasts 1 day; the cookie does not outlive it. */
export const SESSION_MAX_AGE = 60 * 60 * 24;

/** A non-2xx answer from the backend, with Retry-After in minutes. */
export class BackendError extends Error {
  readonly status: number;
  readonly minutes: number;
  /** The answer's error `type` (e.g. `turnstile_failed`), when it had one. */
  readonly type?: string;
  /** The answer's error `code` (e.g. `email_in_use`), when it had one. */
  readonly code?: string;
  constructor(status: number, minutes: number, type?: string, code?: string) {
    super(`backend answered ${status}`);
    this.status = status;
    this.minutes = minutes;
    this.type = type;
    this.code = code;
  }
}

/**
 * POST JSON to the backend. Plain fetch, not the SDK: the SDK's FetchError drops the response
 * headers, and the 429's Retry-After is what the shopper is told to wait.
 */
export async function post<T>(
  path: string,
  body: object,
  headers: Record<string, string>,
  { method = "POST", signal }: { method?: "POST" | "DELETE"; signal?: AbortSignal } = {},
): Promise<T> {
  const env = serverEnv();
  const res = await fetch(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}${path}`, {
    method,
    cache: "no-store",
    ...(signal ? { signal } : {}),
    headers: {
      "content-type": "application/json",
      ...(env.MEDUSA_PUBLISHABLE_KEY
        ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
        : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = res.headers.get("content-type")?.includes("application/json")
      ? ((await res.json().catch(() => ({}))) as { type?: string; code?: string })
      : {};
    throw new BackendError(
      res.status,
      waitMinutes(res.headers.get("retry-after")),
      err.type,
      err.code,
    );
  }
  // Not every answer is JSON: reset-password answers 201 with the text "Created".
  const json = res.headers.get("content-type")?.includes("application/json");
  return (json ? await res.json() : {}) as T;
}

/** Shopper IP for the backend's rate limit, without any (old) customer session. */
export async function ipHeaders() {
  const headers = await backendClientHeaders();
  delete headers.authorization;
  return headers;
}

/**
 * GA4 sign_up / login (issue 552): a 5-minute marker the next page turns into the event and
 * deletes (components/analytics/TrackAuth.tsx). Readable by the page; it holds only the event name
 * and the sign-in method, never who signed in. Sent only if the visitor accepted analytics.
 */
export async function markAuthEvent(name: AuthEventName, method: AuthMethod) {
  (await cookies()).set(AUTH_EVENT_COOKIE, authEventValue(name, method), {
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 300,
  });
}

/** Store the session and give the guest cart to the customer (#199). */
export async function startSession(token: string, ip: Record<string, string>) {
  const jar = await cookies();
  jar.set(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  // The header's "My account" label (lib/signed-in.ts): readable by the page, no customer data.
  jar.set(SIGNED_IN_COOKIE, "1", {
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  const cartId = jar.get(CART_COOKIE)?.value;
  if (!cartId) return;
  try {
    await post(`/store/carts/${cartId}/customer`, {}, { ...ip, authorization: `Bearer ${token}` });
  } catch (err) {
    // A completed or foreign cart: the shopper keeps signing in; the cart stays a guest cart.
    console.warn(
      "cart transfer on sign-in failed",
      err instanceof BackendError ? err.status : undefined,
    );
  }
}
