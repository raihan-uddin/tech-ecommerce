"use server";

import { FetchError } from "@medusajs/js-sdk";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  parseForgot,
  parseLogin,
  parseRegister,
  parseReset,
  safeNext,
  type Errors,
  type LoginField,
  type RegisterField,
  type ResetField,
} from "../auth.ts";
import { AUTH_COOKIE, backendClientHeaders } from "../backend-headers.ts";
import { CART_COOKIE } from "../cart.ts";
import { medusa } from "../medusa.ts";

// Customer sign-in (#214-#216) against the backend's `phonepass` provider (#213): phone or email
// + password, `phone_taken` (409) on register, 429 after 5 failures in 15 minutes, reset by email
// link only. Never via `sdk.auth.*`: the SDK is one instance per server, and its token storage
// would be shared between shoppers. Every call passes its headers explicitly.

const PROVIDER = "/auth/customer/phonepass";
/** Medusa customer JWT; the backend decides its real expiry (an expired one is a 401). */
const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

export type LoginState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<LoginField> }
  /** Wrong phone/email or password: one generic message, never which one. */
  | { status: "denied" }
  | { status: "rate" }
  | { status: "error" };

export type RegisterState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<RegisterField> }
  /** This number already has an account: link to sign in with it prefilled. */
  | { status: "taken"; phone: string }
  | { status: "rate" }
  | { status: "error" };

export type ForgotState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<"email"> }
  /** Shown whether or not the email has an account. */
  | { status: "sent" }
  | { status: "rate" }
  | { status: "error" };

export type ResetState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<ResetField | "token"> }
  | { status: "done" }
  /** Link used, expired or unknown: ask for a new one. */
  | { status: "expired" }
  | { status: "error" };

const status = (err: unknown) => (err instanceof FetchError ? err.status : undefined);

async function post<T>(path: string, body: object, headers: Record<string, string>) {
  return medusa().client.fetch<T>(path, { method: "POST", body, headers });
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
  const cartId = jar.get(CART_COOKIE)?.value;
  if (!cartId) return;
  try {
    await post(`/store/carts/${cartId}/customer`, {}, { ...ip, authorization: `Bearer ${token}` });
  } catch (err) {
    // A completed or foreign cart: the shopper keeps signing in; the cart stays a guest cart.
    console.warn("cart transfer on sign-in failed", status(err));
  }
}

async function login(
  id: { phone?: string; email?: string },
  password: string,
  ip: Record<string, string>,
) {
  const res = await post<{ token?: string }>(PROVIDER, { ...id, password }, ip);
  if (!res.token) throw new Error("phonepass login returned no token");
  return res.token;
}

export async function signIn(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = parseLogin(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const { password, ...id } = parsed.value;
  try {
    const ip = await ipHeaders();
    await startSession(await login(id, password, ip), ip);
  } catch (err) {
    const s = status(err);
    if (s === 401 || s === 400) return { status: "denied" };
    if (s === 429) return { status: "rate" };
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
      ip,
    );
    await post(
      "/store/customers",
      {
        first_name: v.first_name,
        last_name: v.last_name,
        phone: v.phone,
        ...(v.email ? { email: v.email } : {}),
        // #214: when the terms were accepted.
        metadata: { terms_accepted_at: new Date().toISOString() },
      },
      { ...ip, authorization: `Bearer ${registration}` },
    );
    await startSession(await login({ phone: v.phone }, v.password, ip), ip);
  } catch (err) {
    const s = status(err);
    if (s === 409) return { status: "taken", phone: v.phone };
    if (s === 429) return { status: "rate" };
    console.error("register failed", err);
    return { status: "error" };
  }
  redirect(safeNext(form.get("next")));
}

export async function requestReset(_prev: ForgotState, form: FormData): Promise<ForgotState> {
  const parsed = parseForgot(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  try {
    await post(`${PROVIDER}/reset-password`, { identifier: parsed.value.email }, await ipHeaders());
  } catch (err) {
    if (status(err) === 429) return { status: "rate" };
    // Same answer whether or not the email has an account: only real outages are errors.
    if (status(err) === undefined || status(err)! >= 500) {
      console.error("reset request failed", err);
      return { status: "error" };
    }
  }
  return { status: "sent" };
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
    console.error("password update failed", err);
    return { status: "error" };
  }
}
