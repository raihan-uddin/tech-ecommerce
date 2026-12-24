import "server-only";
import { cookies } from "next/headers";
import { localePath } from "../i18n/alternates.ts";
import { safeNext } from "./auth.ts";
import { BackendError, ipHeaders, markAuthEvent, post, startSession } from "./auth-session.ts";
import { AUTH_COOKIE, backendClientHeaders } from "./backend-headers.ts";
import { serverEnv } from "./env.ts";
import { routes } from "./routes.ts";

// "Continue with Google" (#920). Everything runs on the storefront server, like the password
// sign-in: the browser only follows redirects (shop → Google → shop) and never calls the backend.
// 1. /account/google asks the backend for Google's sign-in address, keeps its one-time `state`
//    and the `next` page in a short httpOnly cookie, and sends the shopper to Google.
// 2. Google sends the shopper to /account/google/callback. The `state` must equal the cookie's
//    (so nobody can sign a shopper into another person's account with a forged link); then the
//    backend checks the code and the ID token, the account step finds, links or creates the
//    customer (POST /store/customers/google), and the refreshed token becomes the session cookie,
//    as for a password sign-in.

/** Set (to "on") when the backend has Google keys: the compose file derives it from them. */
export const googleSignInOn = () => serverEnv().GOOGLE_SIGN_IN === "on";

const PENDING_COOKIE = "tn_google";
/** Long enough to choose an account at Google, short enough that a stale start expires. */
const PENDING_MAX_AGE = 600;
const GOOGLE_ORIGIN = "https://accounts.google.com";
/** Each backend call gives up after this long, so a hung backend cannot hold the redirect. */
const BACKEND_TIMEOUT_MS = 10_000;
const timeout = () => ({ signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS) });

export type GoogleOutcome = "failed" | "cancelled" | "unverified" | "off" | "in_use";

/**
 * "sign-in" from the sign-in pages; from Profile, for a signed-in customer: "connect" adds Google,
 * "delete" confirms a request to delete an account without a password (issue 223).
 */
export type GoogleMode = "sign-in" | "connect" | "delete";
export type ConnectOutcome =
  | "connected"
  | "linked_elsewhere"
  | "already_connected"
  | "failed"
  | "cancelled"
  // The connect was not preceded by the password step (issue 1557).
  | "reauth";

/** What Profile says about the request to delete the account (issue 223). */
export type DeletionOutcome =
  "sent" | "withdrawn" | "failed" | "cancelled" | "wrong_google" | "rate";

/** The `state` of Google's sign-in address, only for Google's own host over https. */
export function googleState(location: unknown): string | null {
  if (typeof location !== "string") return null;
  try {
    const url = new URL(location);
    const state = url.searchParams.get("state");
    return url.origin === GOOGLE_ORIGIN && state && /^[0-9a-f]{16,128}$/.test(state) ? state : null;
  } catch {
    return null;
  }
}

/** The pending sign-in kept between the two steps. */
export function readPending(
  raw: string | undefined,
): { state: string; next: string; mode: GoogleMode; grant?: string } | null {
  try {
    const v = JSON.parse(raw ?? "") as {
      state?: unknown;
      next?: unknown;
      mode?: unknown;
      grant?: unknown;
    };
    return typeof v.state === "string" && v.state
      ? {
          state: v.state,
          next: safeNext(v.next),
          mode: v.mode === "connect" || v.mode === "delete" ? v.mode : "sign-in",
          ...(typeof v.grant === "string" && v.grant.length <= 512 ? { grant: v.grant } : {}),
        }
      : null;
  } catch {
    return null;
  }
}

/** The locale of a same-site path: "/bn/…" is Bangla. */
const localeOf = (path: string) => (path === "/bn" || path.startsWith("/bn/") ? "bn" : "en");

/** Back to sign-in with a reason the page shows, keeping `next`. */
export function loginWith(outcome: GoogleOutcome, next: string): string {
  const q = new URLSearchParams({ google: outcome, next });
  return `${localePath(routes.login, localeOf(next))}?${q}`;
}

/** Back to Profile after connecting Google, with the result the page shows. */
export function profileWith(outcome: ConnectOutcome, next: string): string {
  return `${localePath(routes.accountProfile, localeOf(next))}?${new URLSearchParams({ google: outcome })}`;
}

/** Back to Profile's "Delete account" card with the result it shows. */
export function deletionWith(outcome: DeletionOutcome, next: string): string {
  return `${localePath(routes.accountProfile, localeOf(next))}?${new URLSearchParams({ deletion: outcome })}#delete-account`;
}

/** Where a signed-in shopper goes: `next`, or first the profile to add a mobile number. */
export function afterSignIn(next: string, hasPhone: boolean): string {
  if (hasPhone) return next;
  const q = new URLSearchParams({ add: "phone", next });
  return `${localePath(routes.accountProfile, localeOf(next))}?${q}`;
}

/**
 * Step 1: Google's sign-in address, or a sign-in page URL saying why not. Connecting needs the
 * `grant` from the password step (issue 1557); it rides in the pending cookie to step 2.
 */
export async function startGoogle(
  next: string,
  mode: GoogleMode = "sign-in",
  grant?: string,
): Promise<string> {
  if (!googleSignInOn()) return loginWith("off", next);
  // Connecting and deleting need a signed-in customer: without a session it is a normal sign-in page.
  if (mode !== "sign-in" && !(await cookies()).has(AUTH_COOKIE)) return loginWith("failed", next);
  if (mode === "connect" && !grant) return profileWith("reauth", next);
  const env = serverEnv();
  let location: unknown;
  try {
    const res = await fetch(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/auth/customer/google`, {
      cache: "no-store",
      headers: await ipHeaders(),
      ...timeout(),
    });
    if (res.ok) location = ((await res.json()) as { location?: unknown }).location;
    else console.warn("google sign-in start failed", res.status);
  } catch (err) {
    console.error("google sign-in start failed", err);
  }
  const state = googleState(location);
  if (!state) {
    if (mode === "delete") return deletionWith("failed", next);
    return mode === "connect" ? profileWith("failed", next) : loginWith("failed", next);
  }
  const pending = { state, next, mode, ...(mode === "connect" ? { grant } : {}) };
  (await cookies()).set(PENDING_COOKIE, JSON.stringify(pending), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: PENDING_MAX_AGE,
  });
  return location as string;
}

/** Step 2: finish the sign-in from Google's answer; returns where to send the shopper. */
export async function finishGoogle(query: URLSearchParams): Promise<string> {
  const jar = await cookies();
  const pending = readPending(jar.get(PENDING_COOKIE)?.value);
  jar.delete(PENDING_COOKIE);
  const next = pending?.next ?? "/";
  if (!googleSignInOn()) return loginWith("off", next);
  const connecting = pending?.mode === "connect";
  // The shopper pressed Cancel at Google (or Google refused): nothing to finish.
  if (query.get("error")) {
    if (pending?.mode === "delete") return deletionWith("cancelled", next);
    return connecting ? profileWith("cancelled", next) : loginWith("cancelled", next);
  }
  const code = query.get("code");
  const state = query.get("state");
  if (!pending || !code || !state || state !== pending.state) return loginWith("failed", next);
  if (connecting) return connectGoogle(code, state, next, pending.grant);
  if (pending.mode === "delete") return requestDeletion(code, state, next);

  try {
    const ip = await ipHeaders();
    const qs = new URLSearchParams({ code, state });
    const { token: first } = await post<{ token?: string }>(
      `/auth/customer/google/callback?${qs}`,
      {},
      ip,
      timeout(),
    );
    if (!first) throw new Error("google callback returned no token");
    const account = await post<{ has_phone?: boolean; result?: "existing" | "created" }>(
      "/store/customers/google",
      { terms_accepted: true },
      { ...ip, authorization: `Bearer ${first}` },
      timeout(),
    );
    // The first token was issued before the login had a customer: refresh it to carry one.
    const { token } = await post<{ token?: string }>(
      "/auth/token/refresh",
      {},
      { ...ip, authorization: `Bearer ${first}` },
      timeout(),
    );
    if (!token) throw new Error("token refresh returned no token");
    await startSession(token, ip);
    await markAuthEvent(account.result === "created" ? "sign_up" : "login", "google");
    return afterSignIn(next, account.has_phone === true);
  } catch (err) {
    if (err instanceof BackendError && err.status === 403) return loginWith("unverified", next);
    // The email is on an account already: its owner signs in and connects Google from Profile.
    if (err instanceof BackendError && err.status === 409) return loginWith("in_use", next);
    console.error("google sign-in failed", err instanceof BackendError ? err.status : err);
    return loginWith("failed", next);
  }
}

/** Profile's "Connect Google": link the Google login to the signed-in customer (#920). */
async function connectGoogle(
  code: string,
  state: string,
  next: string,
  grant: string | undefined,
): Promise<string> {
  if (!grant) return profileWith("reauth", next);
  try {
    await post(
      "/store/customers/me/google/connect",
      { code, state, grant },
      await backendClientHeaders(),
      timeout(),
    );
    return profileWith("connected", next);
  } catch (err) {
    const status = err instanceof BackendError ? err.status : undefined;
    if (status === 401) return loginWith("failed", next);
    if (status === 403) return profileWith("reauth", next);
    if (status === 409 && err instanceof BackendError) {
      return profileWith(
        err.code === "already_connected" ? "already_connected" : "linked_elsewhere",
        next,
      );
    }
    console.error("google connect failed", status ?? err);
    return profileWith("failed", next);
  }
}

/** Profile's "Delete account" without a password: the backend checks it is the linked login (#223). */
async function requestDeletion(code: string, state: string, next: string): Promise<string> {
  try {
    await post(
      "/store/customers/me/deletion-request",
      { google: { code, state }, locale: localeOf(next) },
      await backendClientHeaders(),
      timeout(),
    );
    return deletionWith("sent", next);
  } catch (err) {
    const { status, code: reason } = err instanceof BackendError ? err : {};
    if (status === 403 && reason === "wrong_google") return deletionWith("wrong_google", next);
    if (status === 429) return deletionWith("rate", next);
    if (status === 401 && reason !== "not_google") return loginWith("failed", next);
    console.error("deletion request failed", status ?? err);
    return deletionWith("failed", next);
  }
}
