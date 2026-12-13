"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  parseForgot,
  parseLogin,
  parseRegister,
  parseReset,
  safeNext,
  waitMinutes,
  type Errors,
  type LoginField,
  type RegisterField,
  type ResetField,
} from "../auth.ts";
import { currentCustomer } from "../account.ts";
import { AUTH_COOKIE, backendClientHeaders } from "../backend-headers.ts";
import { CART_COOKIE } from "../cart.ts";
import { serverEnv } from "../env.ts";
import { SIGNED_IN_COOKIE } from "../signed-in.ts";
import { isTurnstileFailure, turnstileHeader } from "../turnstile.ts";

// Customer sign-in (#214-#216) against the backend's `phonepass` provider (#213, contract in
// apps/backend/README.md "Customer login"): phone or email + password, 409 `phone_taken` on
// register, 401 for every wrong login, 429 + Retry-After when rate limited, reset by email link
// only. Server side only (the browser never calls /auth/*), and never via `sdk.auth.*`: the SDK
// is one instance per server, and its token storage would be shared between shoppers. Every call
// carries the shopper's IP (`backendClientHeaders`), so the backend's per-IP limits count each
// shopper, not the storefront server.

const PROVIDER = "/auth/customer/phonepass";
/** The backend's customer JWT lasts 1 day; the cookie does not outlive it. */
const SESSION_MAX_AGE = 60 * 60 * 24;

/** Rate limited: the shopper is told how many minutes to wait (from Retry-After). */
type Rate = { status: "rate"; minutes: number };
/** The Turnstile bot check failed (#34): sign-up and reset-link requests. */
type Bot = { status: "bot" };

export type LoginState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<LoginField> }
  /** Wrong phone/email or password: one generic message, never which one. */
  | { status: "denied" }
  | Rate
  | { status: "error" };

export type RegisterState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<RegisterField> }
  /** This number already has an account: link to sign in with it prefilled. */
  | { status: "taken"; phone: string }
  | Rate
  | Bot
  | { status: "error" };

export type ForgotState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<"email"> }
  /** Shown whether or not the email has an account. */
  | { status: "sent" }
  | Rate
  | Bot
  | { status: "error" };

export type ResetState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<ResetField | "token"> }
  | { status: "done" }
  /** Link used, expired or unknown: ask for a new one. */
  | { status: "expired" }
  | Rate
  | { status: "error" };

/** A non-2xx answer from the backend, with Retry-After in minutes. */
class BackendError extends Error {
  readonly status: number;
  readonly minutes: number;
  /** The answer's error `type` (e.g. `turnstile_failed`), when it had one. */
  readonly type?: string;
  constructor(status: number, minutes: number, type?: string) {
    super(`backend answered ${status}`);
    this.status = status;
    this.minutes = minutes;
    this.type = type;
  }
}

const status = (err: unknown) => (err instanceof BackendError ? err.status : undefined);
const bot = (err: unknown) =>
  err instanceof BackendError && isTurnstileFailure(err.status, err.type);
const rate = (err: unknown): Rate => ({
  status: "rate",
  minutes: err instanceof BackendError ? err.minutes : waitMinutes(null),
});

/**
 * POST JSON to the backend. Plain fetch, not the SDK: the SDK's FetchError drops the response
 * headers, and the 429's Retry-After is what the shopper is told to wait.
 */
async function post<T>(path: string, body: object, headers: Record<string, string>): Promise<T> {
  const env = serverEnv();
  const res = await fetch(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}${path}`, {
    method: "POST",
    cache: "no-store",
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
    const type =
      res.status === 403
        ? ((await res.json().catch(() => ({}))) as { type?: string }).type
        : undefined;
    throw new BackendError(res.status, waitMinutes(res.headers.get("retry-after")), type);
  }
  // Not every answer is JSON: reset-password answers 201 with the text "Created".
  const json = res.headers.get("content-type")?.includes("application/json");
  return (json ? await res.json() : {}) as T;
}

/** Shopper IP for the backend's rate limit, without any (old) customer session. */
async function ipHeaders() {
  const headers = await backendClientHeaders();
  delete headers.authorization;
  return headers;
}

/** Store the session and give the guest cart to the customer (#199). */
async function startSession(token: string, ip: Record<string, string>) {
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
    console.warn("cart transfer on sign-in failed", status(err));
  }
}

/** Phone (any format) or email + password → the customer JWT. */
async function login(identifier: string, password: string, ip: Record<string, string>) {
  const res = await post<{ token?: string }>(PROVIDER, { identifier, password }, ip);
  if (!res.token) throw new Error("phonepass login returned no token");
  return res.token;
}

export async function signIn(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = parseLogin(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const { phone, email, password } = parsed.value;
  try {
    const ip = await ipHeaders();
    await startSession(await login((phone ?? email)!, password, ip), ip);
  } catch (err) {
    const s = status(err);
    if (s === 401 || s === 400) return { status: "denied" };
    if (s === 429) return rate(err);
    console.error("sign in failed", err);
    return { status: "error" };
  }
  redirect(safeNext(form.get("next")));
}

export async function register(_prev: RegisterState, form: FormData): Promise<RegisterState> {
  const parsed = parseRegister(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const v = parsed.value;
  try {
    const ip = await ipHeaders();
    const { token: registration } = await post<{ token: string }>(
      `${PROVIDER}/register`,
      { phone: v.phone, ...(v.email ? { email: v.email } : {}), password: v.password },
      { ...ip, ...turnstileHeader(form) },
    );
    await post(
      "/store/customers",
      {
        first_name: v.first_name,
        last_name: v.last_name,
        // No phone: the backend sets it from the login (#213). Email is optional.
        ...(v.email ? { email: v.email } : {}),
        // #214: when the terms were accepted.
        metadata: { terms_accepted_at: new Date().toISOString() },
      },
      { ...ip, authorization: `Bearer ${registration}` },
    );
    await startSession(await login(v.phone, v.password, ip), ip);
  } catch (err) {
    const s = status(err);
    if (s === 409) return { status: "taken", phone: v.phone };
    if (bot(err)) return { status: "bot" };
    if (s === 429) return rate(err);
    console.error("register failed", err);
    return { status: "error" };
  }
  redirect(safeNext(form.get("next")));
}

/** Ask the backend to email a reset link, in the shopper's language (/bn/account/reset-password). */
async function sendReset(email: string, form: FormData): Promise<ForgotState> {
  const locale = form.get("locale") === "bn" ? "bn" : "en";
  try {
    await post(
      `${PROVIDER}/reset-password`,
      { identifier: email, locale },
      { ...(await ipHeaders()), ...turnstileHeader(form) },
    );
  } catch (err) {
    if (status(err) === 429) return rate(err);
    if (bot(err)) return { status: "bot" };
    // Same answer whether or not the email has an account: only real outages are errors.
    if (status(err) === undefined || status(err)! >= 500) {
      console.error("reset request failed", err);
      return { status: "error" };
    }
  }
  return { status: "sent" };
}

export async function requestReset(_prev: ForgotState, form: FormData): Promise<ForgotState> {
  const parsed = parseForgot(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  return sendReset(parsed.value.email, form);
}

/**
 * Change password from the profile page (#223). The backend has no "current password + new
 * password" route: the only way to set a password is the emailed single-use link, so a signed-in
 * customer gets that link at the email on their own account (never one from the form).
 */
export async function sendPasswordLink(_prev: ForgotState, form: FormData): Promise<ForgotState> {
  const email = (await currentCustomer())?.email;
  return email ? sendReset(email, form) : { status: "error" };
}

export async function resetPassword(_prev: ResetState, form: FormData): Promise<ResetState> {
  const parsed = parseReset(form);
  if (!parsed.ok) {
    return parsed.errors.token
      ? { status: "expired" }
      : { status: "invalid", errors: parsed.errors };
  }
  try {
    await post(`${PROVIDER}/update`, parsed.value, await ipHeaders());
    return { status: "done" };
  } catch (err) {
    const s = status(err);
    if (s === 400 || s === 401 || s === 404) return { status: "expired" };
    if (s === 429) return rate(err);
    console.error("password update failed", err);
    return { status: "error" };
  }
}

/** Sign out: drop the session, and the cart cookie (that cart now belongs to the customer). */
export async function signOut(form: FormData): Promise<void> {
  const jar = await cookies();
  jar.delete(AUTH_COOKIE);
  jar.delete(SIGNED_IN_COOKIE);
  jar.delete(CART_COOKIE);
  redirect(safeNext(form.get("next")));
}
