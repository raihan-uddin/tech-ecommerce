"use server";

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
import {
  BackendError,
  endSession,
  ipHeaders,
  markAuthEvent,
  markSignedUp,
  post,
  startSession,
} from "../auth-session.ts";
import { isTurnstileFailure, turnstileHeader } from "../turnstile.ts";

// Customer sign-in (#214-#216) against the backend's `phonepass` provider (#213, contract in
// apps/backend/README.md "Customer login"): phone or email + password, 409 `phone_taken` or
// `email_in_use` on register, 401 for every wrong login, 429 + Retry-After when rate limited, reset by email link
// only. Server side only (the browser never calls /auth/*), and never via `sdk.auth.*`: the SDK
// is one instance per server, and its token storage would be shared between shoppers. Every call
// carries the shopper's IP (`backendClientHeaders`), so the backend's per-IP limits count each
// shopper, not the storefront server.

const PROVIDER = "/auth/customer/phonepass";

/** Rate limited: the shopper is told how many minutes to wait (from Retry-After). */
type Rate = { status: "rate"; minutes: number };
/** The Turnstile bot check failed (#34): sign-up and reset-link requests. */
type Bot = { status: "bot" };

export type LoginState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<LoginField> }
  /** Wrong phone/email or password: one generic message, never which one. */
  | { status: "denied" }
  /** The password is right, but the last reset could not be finished: ask for a new link. */
  | { status: "unfinished" }
  | Rate
  | { status: "error" };

export type RegisterState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<RegisterField> }
  /** This number already has an account: link to sign in with it prefilled. */
  | { status: "taken"; phone: string }
  /** No account can be made with this email (issue 2111): the form says what to do instead. */
  | { status: "emailTaken" }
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
  /** The backend could not finish the reset; the link is used up: ask for a new one. */
  | { status: "unfinished" }
  | Rate
  | { status: "error" };

const status = (err: unknown) => (err instanceof BackendError ? err.status : undefined);
/**
 * Sign-up with an email an account already uses: 409 `email_in_use`, from the register call or,
 * when the email got its account between the two calls, from POST /store/customers.
 */
const emailTaken = (err: unknown) =>
  err instanceof BackendError && err.status === 409 && err.code === "email_in_use";
/** The backend could not finish a password reset: 500 `reset_unfinished`. */
const unfinished = (err: unknown) => err instanceof BackendError && err.code === "reset_unfinished";
const bot = (err: unknown) =>
  err instanceof BackendError && isTurnstileFailure(err.status, err.type);
const rate = (err: unknown): Rate => ({
  status: "rate",
  minutes: err instanceof BackendError ? err.minutes : waitMinutes(null),
});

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
    await markAuthEvent("login", "password");
  } catch (err) {
    const s = status(err);
    if (s === 401 || s === 400) return { status: "denied" };
    if (s === 429) return rate(err);
    console.error("sign in failed", err);
    if (unfinished(err)) return { status: "unfinished" };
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
      {
        ...ip,
        authorization: `Bearer ${registration}`,
        // The language of the confirm-your-email link (issue 1588).
        ...(form.get("locale") === "bn" ? { "x-medusa-locale": "bn" } : {}),
      },
    );
    await startSession(await login(v.phone, v.password, ip), ip);
    await markAuthEvent("sign_up", "password");
    await markSignedUp(Boolean(v.email));
  } catch (err) {
    const s = status(err);
    if (emailTaken(err)) return { status: "emailTaken" };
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
    if (unfinished(err)) return { status: "unfinished" };
    return { status: "error" };
  }
}

/** Sign out: drop the session and what this browser holds of the customer (endSession). */
export async function signOut(form: FormData): Promise<void> {
  await endSession();
  redirect(safeNext(form.get("next")));
}

/**
 * The login page found a session the backend no longer accepts (password or email changed on
 * another device, account erased): the same clean-up as signing out. Asks again first, so a
 * sign-in in another tab meanwhile is kept; when that cannot be answered, nothing is cleared.
 */
export async function clearEndedSession(): Promise<void> {
  if ((await currentCustomer().catch(() => undefined)) === null) await endSession();
}
