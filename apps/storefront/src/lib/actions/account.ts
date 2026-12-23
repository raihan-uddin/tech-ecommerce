"use server";

import { FetchError } from "@medusajs/js-sdk";
import { normalizeBdMobile } from "@technova/ui";
import { redirect } from "next/navigation";
import { localePath } from "../../i18n/alternates.ts";
import { parseAddress, toCustomerAddress, type AddressErrors } from "../addresses.ts";
import { safeNext } from "../auth.ts";
import { backendClientHeaders } from "../backend-headers.ts";
import { medusa } from "../medusa.ts";
import { cancelReason, postCancel, type CancelResult } from "../order-cancel.ts";
import { alertCancelReturn } from "../own-demand.ts";
import { routes } from "../routes.ts";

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
  return typeof id === "string" && /^[\w-]{1,64}$/.test(id) ? id : null;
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

export async function deleteAddress(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const id = idOf(form);
  try {
    if (id) await medusa().store.customer.deleteAddress(id, await backendClientHeaders());
  } catch (err) {
    if (status(err) === 401) toLogin(locale, routes.accountAddresses);
    // Already deleted (a second click, another tab): the list shows the truth.
    if (status(err) !== 404) throw err;
  }
  redirect(localePath(routes.accountAddresses, locale));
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
    if (status(err) !== 404) throw err;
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
