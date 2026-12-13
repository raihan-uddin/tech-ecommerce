import "server-only";
import { cookies } from "next/headers";
import { localePath } from "../i18n/alternates.ts";
import { safeNext } from "./auth.ts";
import { BackendError, ipHeaders, post, startSession } from "./auth-session.ts";
import { AUTH_COOKIE, backendClientHeaders } from "./backend-headers.ts";
import { serverEnv } from "./env.ts";
import { routes } from "./routes.ts";

// "Continue with Google" and "Continue with Facebook" (#920). Everything runs on the storefront
// server, like the password sign-in: the browser only follows redirects (shop → provider → shop)
// and never calls the backend.
// 1. /account/{provider} asks the backend for the provider's sign-in address, keeps its one-time
//    `state` and the `next` page in a short httpOnly cookie, and sends the shopper there.
// 2. The provider sends the shopper to /account/{provider}/callback. The `state` must equal the
//    cookie's (so nobody can sign a shopper into another person's account with a forged link);
//    then the backend checks the code with the provider, the account step finds, links or creates
//    the customer (POST /store/customers/{provider}), and the refreshed token becomes the session
//    cookie, as for a password sign-in.

export const SOCIAL = ["google", "facebook"] as const;
export type Social = (typeof SOCIAL)[number];

/** Where each provider's sign-in page must be: nothing else is ever followed. */
const SIGN_IN_PAGE: Record<Social, RegExp> = {
  google: /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth$/,
  facebook: /^https:\/\/www\.facebook\.com\/v\d+\.\d+\/dialog\/oauth$/,
};

/** On when the backend has the provider's keys: the compose file derives these from them. */
export function socialOn(provider: Social): boolean {
  const env = serverEnv();
  return (provider === "google" ? env.GOOGLE_SIGN_IN : env.FACEBOOK_SIGN_IN) === "on";
}

const PENDING_COOKIE = "tn_social";
/** Long enough to sign in at the provider, short enough that a stale start expires. */
const PENDING_MAX_AGE = 600;

export type SocialOutcome = "failed" | "cancelled" | "unverified" | "off" | "in_use";

/** "sign-in" from the sign-in pages; "connect" from Profile (a signed-in customer adds one). */
export type SocialMode = "sign-in" | "connect";
export type ConnectOutcome =
  "connected" | "linked_elsewhere" | "already_connected" | "failed" | "cancelled";

/** The `state` of a provider's sign-in address, only for that provider's own page over https. */
export function providerState(provider: Social, location: unknown): string | null {
  if (typeof location !== "string") return null;
  try {
    const url = new URL(location);
    const state = url.searchParams.get("state");
    return SIGN_IN_PAGE[provider].test(url.origin + url.pathname) &&
      state &&
      /^[0-9a-f]{16,128}$/.test(state)
      ? state
      : null;
  } catch {
    return null;
  }
}

/** The pending sign-in kept between the two steps. */
export function readPending(
  raw: string | undefined,
): { provider: Social; state: string; next: string; mode: SocialMode } | null {
  try {
    const v = JSON.parse(raw ?? "") as {
      provider?: unknown;
      state?: unknown;
      next?: unknown;
      mode?: unknown;
    };
    const provider = SOCIAL.find((p) => p === v.provider);
    return provider && typeof v.state === "string" && v.state
      ? {
          provider,
          state: v.state,
          next: safeNext(v.next),
          mode: v.mode === "connect" ? "connect" : "sign-in",
        }
      : null;
  } catch {
    return null;
  }
}

/** The locale of a same-site path: "/bn/…" is Bangla. */
const localeOf = (path: string) => (path === "/bn" || path.startsWith("/bn/") ? "bn" : "en");

/** Back to sign-in with a reason the page shows, keeping `next`. */
export function loginWith(outcome: SocialOutcome, provider: Social, next: string): string {
  const q = new URLSearchParams({ social: outcome, via: provider, next });
  return `${localePath(routes.login, localeOf(next))}?${q}`;
}

/** Back to Profile after connecting, with the result the page shows (`?google=connected`). */
export function profileWith(outcome: ConnectOutcome, provider: Social, next: string): string {
  const q = new URLSearchParams({ [provider]: outcome });
  return `${localePath(routes.accountProfile, localeOf(next))}?${q}`;
}

/** Where a signed-in shopper goes: `next`, or first the profile to add a mobile number. */
export function afterSignIn(next: string, hasPhone: boolean): string {
  if (hasPhone) return next;
  const q = new URLSearchParams({ add: "phone", next });
  return `${localePath(routes.accountProfile, localeOf(next))}?${q}`;
}

/** Step 1: the provider's sign-in address, or a sign-in page URL saying why not. */
export async function startSocial(
  provider: Social,
  next: string,
  mode: SocialMode = "sign-in",
): Promise<string> {
  if (!socialOn(provider)) return loginWith("off", provider, next);
  // Connecting needs a signed-in customer.
  if (mode === "connect" && !(await cookies()).has(AUTH_COOKIE)) {
    return loginWith("failed", provider, next);
  }
  const env = serverEnv();
  let location: unknown;
  try {
    const res = await fetch(
      `${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/auth/customer/${provider}`,
      { cache: "no-store", headers: await ipHeaders() },
    );
    if (res.ok) location = ((await res.json()) as { location?: unknown }).location;
    else console.warn(`${provider} sign-in start failed`, res.status);
  } catch (err) {
    console.error(`${provider} sign-in start failed`, err);
  }
  const state = providerState(provider, location);
  if (!state) {
    return mode === "connect"
      ? profileWith("failed", provider, next)
      : loginWith("failed", provider, next);
  }
  (await cookies()).set(PENDING_COOKIE, JSON.stringify({ provider, state, next, mode }), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: PENDING_MAX_AGE,
  });
  return location as string;
}

/** Step 2: finish the sign-in from the provider's answer; returns where to send the shopper. */
export async function finishSocial(provider: Social, query: URLSearchParams): Promise<string> {
  const jar = await cookies();
  const pending = readPending(jar.get(PENDING_COOKIE)?.value);
  jar.delete(PENDING_COOKIE);
  const next = pending?.next ?? "/";
  if (!socialOn(provider)) return loginWith("off", provider, next);
  const connecting = pending?.mode === "connect";
  // The shopper pressed Cancel at the provider (or it refused): nothing to finish.
  if (query.get("error")) {
    return connecting
      ? profileWith("cancelled", provider, next)
      : loginWith("cancelled", provider, next);
  }
  const code = query.get("code");
  const state = query.get("state");
  if (!pending || pending.provider !== provider || !code || !state || state !== pending.state) {
    return loginWith("failed", provider, next);
  }
  if (connecting) return connectSocial(provider, code, state, next);

  try {
    const ip = await ipHeaders();
    const qs = new URLSearchParams({ code, state });
    const { token: first } = await post<{ token?: string }>(
      `/auth/customer/${provider}/callback?${qs}`,
      {},
      ip,
    );
    if (!first) throw new Error(`${provider} callback returned no token`);
    const account = await post<{ has_phone?: boolean }>(
      `/store/customers/${provider}`,
      { terms_accepted: true },
      { ...ip, authorization: `Bearer ${first}` },
    );
    // The first token was issued before the login had a customer: refresh it to carry one.
    const { token } = await post<{ token?: string }>(
      "/auth/token/refresh",
      {},
      { ...ip, authorization: `Bearer ${first}` },
    );
    if (!token) throw new Error("token refresh returned no token");
    await startSession(token, ip);
    return afterSignIn(next, account.has_phone === true);
  } catch (err) {
    if (err instanceof BackendError && err.status === 403) {
      return loginWith("unverified", provider, next);
    }
    // The email is on an account already: its owner signs in and connects from Profile.
    if (err instanceof BackendError && err.status === 409) {
      return loginWith("in_use", provider, next);
    }
    console.error(`${provider} sign-in failed`, err instanceof BackendError ? err.status : err);
    return loginWith("failed", provider, next);
  }
}

/** Profile's "Connect": join the provider's login to the signed-in customer (#920). */
async function connectSocial(
  provider: Social,
  code: string,
  state: string,
  next: string,
): Promise<string> {
  try {
    await post(
      `/store/customers/me/${provider}/connect`,
      { code, state },
      await backendClientHeaders(),
    );
    return profileWith("connected", provider, next);
  } catch (err) {
    const status = err instanceof BackendError ? err.status : undefined;
    if (status === 401) return loginWith("failed", provider, next);
    if (status === 409 && err instanceof BackendError) {
      return profileWith(
        err.code === "already_connected" ? "already_connected" : "linked_elsewhere",
        provider,
        next,
      );
    }
    console.error(`${provider} connect failed`, status ?? err);
    return profileWith("failed", provider, next);
  }
}
