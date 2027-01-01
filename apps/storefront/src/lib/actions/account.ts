"use server";

import { FetchError } from "@medusajs/js-sdk";
import { normalizeBdMobile } from "@technova/ui";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { localePath } from "../../i18n/alternates.ts";
import { parseAddress, toCustomerAddress, type AddressErrors } from "../addresses.ts";
import {
  isEmailToken,
  isStaffEmailToken,
  parseEmailChange,
  parsePasswordChange,
  safeNext,
  type EmailChangeField,
  type Errors,
  type PasswordChangeField,
} from "../auth.ts";
import { BackendError, post, SESSION_MAX_AGE } from "../auth-session.ts";
import { AUTH_COOKIE, backendClientHeaders } from "../backend-headers.ts";
import { emailConfirmation } from "../email-confirmation.ts";
import { deletionWith, startGoogle } from "../google-sign-in.ts";
import { medusa } from "../medusa.ts";
import { cancelReason, postCancel, type CancelResult } from "../order-cancel.ts";
import {
  postReturnRequest,
  returnBody,
  returnErrors,
  type ReturnErrors,
  type ReturnResult,
} from "../order-return.ts";
import { alertCancelReturn } from "../own-demand.ts";
import { routes } from "../routes.ts";
import { isId } from "../id.ts";

// Address book and profile changes (#222, #223): Medusa's customer routes, called server side with
// the customer's session (`backendClientHeaders`). The backend scopes every one of them to the
// signed-in customer, so an address id from another account answers 404.

export type AddressState =
  { status: "idle" } | { status: "invalid"; errors: AddressErrors } | { status: "error" };

export type ProfileState =
  | { status: "idle" }
  | { status: "invalid"; errors: { first_name?: "required"; phone?: "invalid" } }
  /** The mobile number being added already has an account (409 phone_taken). */
  | { status: "taken" }
  | { status: "error" };

const MAX_NAME = 100;
const localeOf = (form: FormData) => (form.get("locale") === "bn" ? "bn" : "en");
const idOf = (form: FormData) => {
  const id = form.get("id");
  return isId(id) ? id : null;
};
const status = (err: unknown) => (err instanceof FetchError ? err.status : undefined);

/** The session ended: sign in again and come back to `path`. */
function toLogin(locale: "en" | "bn", path: string): never {
  redirect(
    `${localePath(routes.login, locale)}?next=${encodeURIComponent(localePath(path, locale))}`,
  );
}

export async function saveAddress(_prev: AddressState, form: FormData): Promise<AddressState> {
  const locale = localeOf(form);
  const parsed = parseAddress(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const body = toCustomerAddress(parsed.value);
  const id = idOf(form);
  try {
    const headers = await backendClientHeaders();
    if (id) await medusa().store.customer.updateAddress(id, body, {}, headers);
    else await medusa().store.customer.createAddress(body, {}, headers);
  } catch (err) {
    if (status(err) === 401) toLogin(locale, routes.accountAddresses);
    console.error("save address failed", status(err));
    return { status: "error" };
  }
  redirect(localePath(routes.accountAddresses, locale));
}

/**
 * Deletes a saved address. When that leaves addresses but no default (the default was the one
 * deleted), the first one left becomes the default, so the checkout still starts filled in
 * (issue 2113). `removed`: the page says so and moves focus there (the focused card is gone).
 */
export async function deleteAddress(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const id = idOf(form);
  let moved = false;
  if (id) {
    const headers = await backendClientHeaders();
    try {
      await medusa().store.customer.deleteAddress(id, headers);
    } catch (err) {
      if (status(err) === 401) toLogin(locale, routes.accountAddresses);
      // Already deleted (a second click, another tab): the list shows the truth, and the
      // default still moves if that deletion left none.
      if (status(err) !== 404) addressFailed(locale, "delete", err);
    }
    moved = await keepDefaultAddress(headers);
  }
  redirect(`${localePath(routes.accountAddresses, locale)}?removed=${moved ? "default" : "1"}`);
}

/** The backend failed: back to the list, which says "That didn't work" (not the error page). */
function addressFailed(locale: "en" | "bn", what: string, err: unknown): never {
  console.error(`address ${what} failed`, status(err) ?? err);
  redirect(`${localePath(routes.accountAddresses, locale)}?failed=1`);
}

/** True when it made another address the default. The address is deleted either way. */
async function keepDefaultAddress(headers: Record<string, string>): Promise<boolean> {
  try {
    const { addresses } = await medusa().store.customer.listAddress({ limit: 50 }, headers);
    const next = addresses[0];
    if (!next || addresses.some((a) => a.is_default_shipping)) return false;
    await medusa().store.customer.updateAddress(
      next.id,
      { is_default_shipping: true },
      {},
      headers,
    );
    return true;
  } catch (err) {
    console.error("default address not moved", status(err));
    return false;
  }
}

/** Cancels one of the customer's own waiting stock or price alerts (issues 925, 905). */
export async function cancelAlert(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const id = idOf(form);
  try {
    if (id) {
      const kind = form.get("kind") === "price" ? "price-alerts" : "alerts";
      await medusa().client.fetch(`/store/demand/${kind}/${id}`, {
        method: "DELETE",
        headers: await backendClientHeaders(),
      });
    }
  } catch (err) {
    if (status(err) === 401) toLogin(locale, routes.accountAlerts);
    // Already cancelled or answered (a second click, another tab): the list shows the truth.
    if (status(err) !== 404) throw err;
  }
  // `removed`: the page says so and moves focus there (the focused row is gone). From the
  // dashboard's panel (issue 789) the customer stays on the dashboard.
  const back =
    alertCancelReturn(form.get("return")) === "dashboard" ? routes.account : routes.accountAlerts;
  redirect(`${localePath(back, locale)}?removed=1`);
}

/** Medusa keeps one default shipping address: setting this one clears the previous default. */
export async function setDefaultAddress(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const id = idOf(form);
  try {
    if (id) {
      await medusa().store.customer.updateAddress(
        id,
        { is_default_shipping: true },
        {},
        await backendClientHeaders(),
      );
    }
  } catch (err) {
    if (status(err) === 401) toLogin(locale, routes.accountAddresses);
    if (status(err) !== 404) addressFailed(locale, "default", err);
  }
  redirect(localePath(routes.accountAddresses, locale));
}

/**
 * Name, and the mobile number only while the account has none (an account made with Google,
 * #920): the backend keeps one account per number (409 `phone_taken`). A number already on the
 * account is the login and the Store API refuses to change it; the email is not a field
 * customers can change either (staff add it after checking identity, backend README
 * "Customer login"). After adding the number, `next` (where the sign-in was going) is next.
 */
export async function updateProfile(_prev: ProfileState, form: FormData): Promise<ProfileState> {
  const locale = localeOf(form);
  const text = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim().slice(0, MAX_NAME) : "";
  };
  const first_name = text("first_name");
  const rawPhone = text("phone");
  const phone = rawPhone ? normalizeBdMobile(rawPhone) : null;
  const errors = {
    ...(first_name ? {} : { first_name: "required" as const }),
    ...(rawPhone && !phone ? { phone: "invalid" as const } : {}),
  };
  if (Object.keys(errors).length) return { status: "invalid", errors };
  try {
    await medusa().store.customer.update(
      { first_name, last_name: text("last_name"), ...(phone ? { phone } : {}) },
      {},
      await backendClientHeaders(),
    );
  } catch (err) {
    if (status(err) === 401) toLogin(locale, routes.accountProfile);
    if (status(err) === 409) return { status: "taken" };
    console.error("update profile failed", status(err));
    return { status: "error" };
  }
  if (phone && form.get("next")) redirect(safeNext(form.get("next")));
  redirect(`${localePath(routes.accountProfile, locale)}?saved=1`);
}

/**
 * Profile's "Disconnect Google" (#920). The backend refuses it (409 `last_login`) when Google is
 * the account's only way to sign in.
 */
export async function disconnectGoogle(form: FormData): Promise<void> {
  const locale = localeOf(form);
  let outcome = "disconnected";
  try {
    await medusa().client.fetch("/store/customers/me/google", {
      method: "DELETE",
      headers: await backendClientHeaders(),
    });
  } catch (err) {
    if (status(err) === 401) toLogin(locale, routes.accountProfile);
    outcome = status(err) === 409 ? "last_login" : status(err) === 404 ? "disconnected" : "failed";
    if (outcome === "failed") console.error("disconnect google failed", status(err));
  }
  redirect(`${localePath(routes.accountProfile, locale)}?google=${outcome}`);
}

/**
 * The signed-in customer cancels their own order before it is packed (issue 1554). The backend
 * checks the order is theirs and still cancellable; the page refreshes on success.
 */
export async function cancelOrder(id: string, reason: unknown): Promise<CancelResult> {
  return postCancel(String(id), await backendClientHeaders(), cancelReason(reason));
}

export type ReturnRequestState =
  | { status: "idle" }
  /** Fields left out, by field name. */
  | { status: "missing"; errors: ReturnErrors }
  | Exclude<ReturnResult, { status: "requested" }>;

/**
 * The signed-in customer asks to return items of their own delivered order (issue 230). The
 * backend checks the order, the return window and the quantities; on success the order page
 * says the request was sent.
 */
export async function requestReturn(
  id: string,
  _prev: ReturnRequestState,
  form: FormData,
): Promise<ReturnRequestState> {
  const body = returnBody(form);
  if (!body) return { status: "missing", errors: returnErrors(form) };
  const result = await postReturnRequest(String(id), await backendClientHeaders(), body);
  if (result.status !== "requested") return result;
  redirect(`${localePath(`${routes.accountOrders}/${id}`, localeOf(form))}?return=requested`);
}

export type ConnectGoogleState =
  | { status: "idle" }
  | { status: "invalid" }
  | { status: "wrong" }
  | { status: "rate"; minutes: number }
  | { status: "error" };

/**
 * Profile's "Connect Google", step 1 (issue 1557): the current password gets a short grant from
 * the backend, then the shopper goes to Google (lib/google-sign-in.ts keeps the grant for the
 * connect). Redirects on success.
 */
export async function connectGoogleWithPassword(
  _prev: ConnectGoogleState,
  form: FormData,
): Promise<ConnectGoogleState> {
  const locale = localeOf(form);
  const raw = form.get("current_password");
  const current_password = typeof raw === "string" ? raw.slice(0, 128) : "";
  if (!current_password) return { status: "invalid" };
  let grant: string | undefined;
  try {
    ({ grant } = await post<{ grant?: string }>(
      "/store/customers/me/google/connect-grant",
      { current_password },
      await backendClientHeaders(),
    ));
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 401 && err.code === "wrong_password") return { status: "wrong" };
      if (err.status === 401) toLogin(locale, routes.accountProfile);
      if (err.status === 429) return { status: "rate", minutes: err.minutes };
    }
    console.error("google connect grant failed", err instanceof BackendError ? err.status : err);
    return { status: "error" };
  }
  if (!grant) return { status: "error" };
  redirect(await startGoogle(localePath(routes.accountProfile, locale), "connect", grant));
}

/** The rotated customer token after a password or email change (same cookie as sign-in). */
async function setSessionCookie(token: string) {
  (await cookies()).set(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}

export type PasswordChangeState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<PasswordChangeField> }
  | { status: "wrong" }
  | { status: "noPassword" }
  | { status: "rate"; minutes: number }
  /** `googleRemoved`: Google sign-in was removed, as its email is not the account's. */
  | { status: "done"; googleRemoved: boolean }
  | { status: "error" };

/** Changes the signed-in customer's password and rotates their session cookie (issue 789). */
export async function changePassword(
  _prev: PasswordChangeState,
  form: FormData,
): Promise<PasswordChangeState> {
  const locale = localeOf(form);
  const parsed = parsePasswordChange(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  try {
    const res = await post<{ ok: true; token?: string; google_removed?: boolean }>(
      "/store/customers/me/password",
      parsed.value,
      await backendClientHeaders(),
    );
    if (res.token) await setSessionCookie(res.token);
    return { status: "done", googleRemoved: res.google_removed === true };
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 401 && err.code === "wrong_password") return { status: "wrong" };
      if (err.status === 401) toLogin(locale, routes.accountProfile);
      if (err.status === 409 && err.code === "no_password") return { status: "noPassword" };
      if (err.status === 429) return { status: "rate", minutes: err.minutes };
    }
    console.error("change password failed", err instanceof BackendError ? err.status : err);
    return { status: "error" };
  }
}

export type EmailChangeState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<EmailChangeField> }
  | { status: "wrong" }
  | { status: "same" }
  | { status: "taken" }
  | { status: "noPassword" }
  | { status: "unavailable" }
  | { status: "rate"; minutes: number }
  | { status: "sent"; email: string }
  | { status: "error" };

/** Requests a customer email change (confirmation link to new address, notice to old; issue 789). */
export async function requestEmailChange(
  _prev: EmailChangeState,
  form: FormData,
): Promise<EmailChangeState> {
  const locale = localeOf(form);
  const parsed = parseEmailChange(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  try {
    await post(
      "/store/customers/me/email",
      { ...parsed.value, locale },
      await backendClientHeaders(),
    );
    return { status: "sent", email: parsed.value.new_email };
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 401 && err.code === "wrong_password") return { status: "wrong" };
      if (err.status === 401) toLogin(locale, routes.accountProfile);
      if (err.status === 400 && err.code === "same_email") return { status: "same" };
      if (err.status === 409 && err.code === "email_in_use") return { status: "taken" };
      if (err.status === 409 && err.code === "no_password") return { status: "noPassword" };
      if (err.status === 503 && err.code === "email_unavailable") return { status: "unavailable" };
      if (err.status === 429) return { status: "rate", minutes: err.minutes };
    }
    console.error("request email change failed", err instanceof BackendError ? err.status : err);
    return { status: "error" };
  }
}

export type EmailConfirmState =
  | { status: "idle" }
  /** An email-change link: the account has its new email. */
  | { status: "changed" }
  /** A confirm-your-email link (issue 1588). `holder`: opened while signed in to its account. */
  | { status: "confirmed"; holder: boolean }
  /** Either kind of link, for another account than the one signed in here. */
  | { status: "other" }
  /** The link is refused, and the signed-in customer's own email is confirmed already. */
  | { status: "already"; email: string }
  /** Used or expired (the backend answers both the same). `resend`: the signed-in customer's own
   * unconfirmed address, which can be sent a new link. */
  | { status: "expired"; resend: string | null }
  /** Not a whole token: a cut-off link. */
  | { status: "invalid" }
  | { status: "taken" }
  | { status: "rate"; minutes: number }
  | { status: "error" };

export type AddEmailState =
  | { status: "idle" }
  | { status: "invalid"; errors: Errors<"phone"> }
  | { status: "done" }
  /** A wrong number or a link that no longer works: the backend answers both the same. */
  | { status: "refused" }
  | { status: "taken" }
  | { status: "rate"; minutes: number }
  | { status: "error" };

/**
 * /account/add-email, the link that staff started for an account without an email (issue 2000):
 * the email is added only with the mobile number the customer signs in with.
 */
export async function addEmailWithNumber(
  _prev: AddEmailState,
  form: FormData,
): Promise<AddEmailState> {
  const token = form.get("token");
  const rawPhone = form.get("phone");
  if (typeof token !== "string" || !isStaffEmailToken(token)) return { status: "refused" };
  const phone = typeof rawPhone === "string" ? normalizeBdMobile(rawPhone.slice(0, 40)) : null;
  if (!phone) return { status: "invalid", errors: { phone: "invalid" } };
  try {
    const res = await post<{ ok: true; token?: string }>(
      "/store/customers/email-confirm",
      { token, phone },
      await backendClientHeaders(),
    );
    if (res.token) await setSessionCookie(res.token);
    return { status: "done" };
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 400) return { status: "refused" };
      if (err.status === 409 && err.code === "email_in_use") return { status: "taken" };
      if (err.status === 429) return { status: "rate", minutes: err.minutes };
    }
    console.error("add email failed", err instanceof BackendError ? err.status : err);
    return { status: "error" };
  }
}

/**
 * The button on /account/confirm-email: uses up the link's single-use token, for an email change
 * (issue 789) or a confirm-your-email link (issue 1588). Works signed in or out.
 */
export async function confirmEmail(
  _prev: EmailConfirmState,
  form: FormData,
): Promise<EmailConfirmState> {
  const raw = form.get("token");
  const token = typeof raw === "string" ? raw : "";
  if (!isEmailToken(token)) return { status: "invalid" };
  const before = await emailConfirmation();
  try {
    // With the customer's own sign-in when there is one: after an email change the backend then
    // sends a fresh token for this browser, and signs every other session of the customer out.
    const res = await post<{
      ok: true;
      kind: "changed" | "confirmed";
      token?: string;
      holder?: boolean;
    }>("/store/customers/email-confirm", { token }, await backendClientHeaders());
    if (res.token) await setSessionCookie(res.token);
    if (res.kind !== "confirmed") {
      // The fresh session comes only when the link is the signed-in customer's own.
      return { status: before && !res.token ? "other" : "changed" };
    }
    // Signed in here, but not to the link's account: another one's link.
    if (before && !res.holder) return { status: "other" };
    return { status: "confirmed", holder: res.holder === true };
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 400) {
        return before?.email && before.confirmed
          ? { status: "already", email: before.email }
          : { status: "expired", resend: before?.email ?? null };
      }
      if (err.status === 409 && err.code === "email_in_use") return { status: "taken" };
      if (err.status === 429) return { status: "rate", minutes: err.minutes };
    }
    console.error("confirm email failed", err instanceof BackendError ? err.status : err);
    return { status: "error" };
  }
}

export type SendConfirmState =
  /** `already`: nothing to confirm. `daily`: the address has had its links for today. */
  | { status: "idle" | "sent" | "already" | "daily" | "unavailable" | "error" }
  | { status: "rate"; minutes: number };

/**
 * Emails the signed-in customer a link that confirms their account email (issue 1588). The form
 * carries no address. An ended session: to sign-in, then back to `next`.
 */
export async function sendEmailConfirmation(
  _prev: SendConfirmState,
  form: FormData,
): Promise<SendConfirmState> {
  const locale = localeOf(form);
  try {
    const res = await post<{ status: "sent" | "confirmed" }>(
      "/store/customers/me/email-confirmation",
      { locale },
      await backendClientHeaders(),
    );
    return { status: res.status === "confirmed" ? "already" : "sent" };
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 401) {
        const next = safeNext(form.get("next"), localePath(routes.account, locale));
        redirect(`${localePath(routes.login, locale)}?next=${encodeURIComponent(next)}`);
      }
      if (err.status === 429) {
        return err.code === "recipient_limit"
          ? { status: "daily" }
          : { status: "rate", minutes: err.minutes };
      }
      if (err.status === 503) return { status: "unavailable" };
    }
    console.error("send confirmation link failed", err instanceof BackendError ? err.status : err);
    return { status: "error" };
  }
}

export type EmailSwitchState = {
  /** `confirm`: the address is not confirmed (any more), so nothing was changed. */
  status: "idle" | "saved" | "confirm" | "error";
  /** Whether the emails are sent now. */
  receive: boolean;
};

/**
 * Turns review requests, or price and stock alert emails, on or off for the signed-in customer's
 * own confirmed address (issues 1738, 1718). The form carries no address. An ended session: to
 * sign-in, then back.
 */
export async function setEmailPreference(
  prev: EmailSwitchState,
  form: FormData,
): Promise<EmailSwitchState> {
  const receive = form.get("receive") === "1";
  const topic = form.get("topic") === "reviews" ? "reviews" : "alerts";
  try {
    await post(
      "/store/customers/me/email-preferences",
      { topic, receive },
      await backendClientHeaders(),
    );
    return { status: "saved", receive };
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 401) toLogin(localeOf(form), routes.accountProfile);
      if (err.status === 409) return { status: "confirm", receive: prev.receive };
    }
    console.error("email preference failed", err instanceof BackendError ? err.status : err);
    return { status: "error", receive: prev.receive };
  }
}

export type DeletionRequestState = {
  status: "idle" | "invalid" | "wrong" | "rate" | "error";
};

/**
 * "Send request" on Profile's "Delete account" card (issue 223): the current password, then the
 * request is open. Nothing is deleted by it; staff check and erase. Redirects on success.
 */
export async function requestAccountDeletion(
  _prev: DeletionRequestState,
  form: FormData,
): Promise<DeletionRequestState> {
  const locale = localeOf(form);
  const raw = form.get("current_password");
  const current_password = typeof raw === "string" ? raw.slice(0, 128) : "";
  if (!current_password) return { status: "invalid" };
  try {
    await post(
      "/store/customers/me/deletion-request",
      { current_password, locale },
      await backendClientHeaders(),
    );
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 401 && err.code === "wrong_password") return { status: "wrong" };
      if (err.status === 401) toLogin(locale, routes.accountProfile);
      if (err.status === 429) return { status: "rate" };
    }
    console.error("deletion request failed", err instanceof BackendError ? err.status : err);
    return { status: "error" };
  }
  redirect(deletionWith("sent", localePath(routes.accountProfile, locale)));
}

/** The same request for an account without a password: Google confirms who asks. */
export async function requestAccountDeletionWithGoogle(form: FormData): Promise<void> {
  redirect(await startGoogle(localePath(routes.accountProfile, localeOf(form)), "delete"));
}

/** Takes the open request back; no password needed. Safe to press twice. */
export async function withdrawAccountDeletion(form: FormData): Promise<void> {
  const locale = localeOf(form);
  let outcome: "withdrawn" | "failed" = "withdrawn";
  try {
    await medusa().client.fetch("/store/customers/me/deletion-request", {
      method: "DELETE",
      headers: await backendClientHeaders(),
    });
  } catch (err) {
    if (status(err) === 401) toLogin(locale, routes.accountProfile);
    console.error("withdraw deletion request failed", status(err));
    outcome = "failed";
  }
  redirect(deletionWith(outcome, localePath(routes.accountProfile, locale)));
}
