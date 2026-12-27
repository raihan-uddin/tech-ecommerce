"use server";

import type { SecurityEvaluateRequest } from "@technova/clients/builder-security";
import { maskAddress } from "@technova/clients/private-paths";
import { redirect, unstable_rethrow } from "next/navigation";
import { localePath } from "../../i18n/alternates.ts";
import { DEFAULT_STATE, decodeState, encodeState } from "../builder/state.ts";
import { backendClientHeaders } from "../backend-headers.ts";
import { settlePaymentFirst, usableCart } from "../cart-session.ts";
import { serverEnv } from "../env.ts";
import { routes } from "../routes.ts";
import { asksDoor, type SavedPackage } from "../builder/account-view.ts";
import { parseLockContact, type LockContact } from "../builder/lock-contact.ts";
import { SHARE_CODE, sharedPath } from "../builder/shared.ts";
import type { FieldError } from "../demand.ts";
import { ONCE_FIELD } from "../form-once.ts";
import { addBuilderPackage, addSecurityPackage } from "./cart.ts";
import { backendUrl } from "../backend-path.ts";
import { isId } from "../id.ts";
import { isTurnstileFailure, turnstileHeader } from "../turnstile.ts";

// Saved packages and quotations in the account (issue 925; backend: issues 225 and 607). Forms
// post here and come back to the page with `?done=` or `?error=`, so they work without JavaScript.
// Every route is scoped to the signed-in customer by the backend (another customer's id: 404).

/** Each call gives up after this long ("try again" on the page). */
const TIMEOUT_MS = 8000;
/** "Email me this quote": a PDF render and a Brevo call (up to 15 s) behind one request. */
const EMAIL_QUOTE_TIMEOUT_MS = 25_000;
const MAX_NAME = 80;

type Locale = "en" | "bn";
type Answer = { status: number; body: Record<string, unknown> };

const localeOf = (form: FormData): Locale => (form.get("locale") === "bn" ? "bn" : "en");
const idOf = (form: FormData) => {
  const id = form.get("id");
  return isId(id) ? id : null;
};

/** Back to `path` with these query values (`?error=unavailable`, `?done=renamed`, …). */
function back(locale: Locale, path: string, params: Record<string, string>): never {
  redirect(`${localePath(path, locale)}?${new URLSearchParams(params)}`);
}

function toLogin(locale: Locale, path: string): never {
  redirect(
    `${localePath(routes.login, locale)}?next=${encodeURIComponent(localePath(path, locale))}`,
  );
}

/** A Store API call with the customer's session; status 0 when it failed or timed out. */
async function call(
  path: string,
  method: "GET" | "POST" | "DELETE",
  body?: object,
  timeoutMs = TIMEOUT_MS,
  extra: Record<string, string> = {},
): Promise<Answer> {
  const env = serverEnv();
  try {
    const res = await fetch(backendUrl(path), {
      method,
      headers: {
        ...(await backendClientHeaders()),
        ...(env.MEDUSA_PUBLISHABLE_KEY
          ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
          : {}),
        ...(body ? { "content-type": "application/json" } : {}),
        ...extra,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return {
      status: res.status,
      body: ((await res.json().catch(() => ({}))) ?? {}) as Answer["body"],
    };
  } catch (err) {
    console.error(`account: ${method} ${maskAddress(path)} failed`, err);
    return { status: 0, body: {} };
  }
}

/** The shared answers: 401 → sign in again; 404 → gone (another tab); else "try again". */
function failed(locale: Locale, path: string, answer: Answer): never {
  if (answer.status === 401) toLogin(locale, path);
  back(locale, path, { error: answer.status === 404 ? "gone" : "unavailable" });
}

const packagePath = (id: string) => `/store/customers/me/packages/${encodeURIComponent(id)}`;

/** Rename a saved package (1–80 characters, like the backend). */
export async function renamePackage(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const id = idOf(form);
  const name = String(form.get("name") ?? "").trim();
  if (!id) back(locale, routes.accountPackages, { error: "gone" });
  if (!name || name.length > MAX_NAME) back(locale, routes.accountPackages, { error: "name" });
  const answer = await call(packagePath(id), "POST", { name });
  if (answer.status !== 200) failed(locale, routes.accountPackages, answer);
  back(locale, routes.accountPackages, { done: "renamed" });
}

/** Delete a saved package for good. Its quotations stay in the quotations list. */
export async function deletePackage(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const id = idOf(form);
  if (id) {
    const answer = await call(packagePath(id), "DELETE");
    // Already gone (a second click, another tab): the list shows the truth.
    if (answer.status !== 200 && answer.status !== 404) {
      failed(locale, routes.accountPackages, answer);
    }
  }
  back(locale, routes.accountPackages, { done: "deleted" });
}

/**
 * Turn a saved package into a quotation (priced now, PDF in the page's language). The same
 * package at the same prices gets its open quotation back. Then the quotations page names it.
 */
export async function quotePackage(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const id = idOf(form);
  if (!id) back(locale, routes.accountPackages, { error: "gone" });
  const answer = await call(`${packagePath(id)}/quote`, "POST", { locale });
  if (answer.status === 200 || answer.status === 201) {
    const quotation = answer.body.quotation as { number?: unknown } | undefined;
    back(locale, routes.accountQuotations, {
      done: "quoted",
      ...(typeof quotation?.number === "string" ? { number: quotation.number } : {}),
    });
  }
  // 409: blocked or incomplete; 429: 20 new quotations a day; 503: the PDF renderer is busy.
  const error =
    answer.status === 409
      ? answer.body.code === "package_deleted" || answer.body.code === "package_changed"
        ? answer.body.code
        : "not_ready"
      : answer.status === 429
        ? "limit"
        : answer.status === 503
          ? "busy"
          : null;
  if (error) back(locale, routes.accountPackages, { error });
  failed(locale, routes.accountPackages, answer);
}

/** The saved package into the cart as one group, priced again by the backend (F-30 Add to Cart). */
export async function addSavedPackage(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const id = idOf(form);
  if (!id) back(locale, routes.accountPackages, { error: "gone" });
  const answer = await call(packagePath(id), "GET");
  if (answer.status !== 200) failed(locale, routes.accountPackages, answer);
  const pkg = answer.body.package as SavedPackage | undefined;
  if (!pkg?.request) back(locale, routes.accountPackages, { error: "unavailable" });
  // The builder asks about a fire or escape door first (the page offers no button here).
  if (asksDoor(pkg)) back(locale, routes.accountPackages, { error: "not_ready" });
  const once = form.get(ONCE_FIELD);
  const added =
    pkg.builder === "security"
      ? // Only an attendance package gets here: the ones with doors were sent to the builder.
        await addSecurityPackage({ request: pkg.request as SecurityEvaluateRequest }, locale, once)
      : await addBuilderPackage(
          { answers: pkg.request.answers, picks: pkg.request.picks ?? {} },
          locale,
          once,
        );
  if (added.status !== "added") {
    // `partial`: a part changed or sold out since it was priced (409); else the cart failed.
    back(locale, routes.accountPackages, {
      error: added.partial ? "cart" : "unavailable",
    });
  }
  redirect(localePath(routes.cart, locale));
}

/**
 * F-30 "Share" (issue 600): a read-only link to the saved package as it is priced now; the
 * customer lands on it (`/b/{code}`) and copies it from there. The link carries no customer data.
 */
export async function sharePackage(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const id = idOf(form);
  if (!id) back(locale, routes.accountPackages, { error: "gone" });
  const read = await call(packagePath(id), "GET");
  if (read.status !== 200) failed(locale, routes.accountPackages, read);
  const pkg = read.body.package as SavedPackage | undefined;
  if (!pkg?.request) back(locale, routes.accountPackages, { error: "unavailable" });
  if (asksDoor(pkg)) back(locale, routes.accountPackages, { error: "not_ready" });
  const answer = await call(`/store/builder/${pkg.builder ?? "cctv"}/share`, "POST", {
    request: pkg.request,
  });
  const code = answer.body.code;
  if (answer.status === 201 && typeof code === "string" && SHARE_CODE.test(code)) {
    redirect(localePath(sharedPath(code), locale));
  }
  // 409: blocked or incomplete; 429: too many new links from this connection.
  if (answer.status === 409) back(locale, routes.accountPackages, { error: "not_ready" });
  if (answer.status === 429) back(locale, routes.accountPackages, { error: "share_limit" });
  failed(locale, routes.accountPackages, answer);
}

/**
 * Fills the customer's own cart from a quotation. Success goes to the cart and a refusal back to the
 * list; what the page asks about first is answered: today's total, or who to call.
 */
async function accept(form: FormData, contact?: LockContact): Promise<Answer> {
  const locale = localeOf(form);
  const id = idOf(form);
  if (!id) back(locale, routes.accountQuotations, { error: "gone" });
  // Only a confirmed total the page sent (digits); never 0 for a missing or empty field.
  const raw = form.get("accept_total");
  const confirmed = typeof raw === "string" && /^\d{1,10}$/.test(raw) ? Number(raw) : undefined;
  let cartId: string;
  try {
    const headers = await backendClientHeaders();
    cartId = await usableCart(headers);
  } catch (err) {
    settlePaymentFirst(err, locale);
    unstable_rethrow(err);
    console.error("account: no cart for accept", err);
    back(locale, routes.accountQuotations, { error: "unavailable" });
  }
  // The backend only fills the customer's own cart: a guest cart becomes theirs first.
  const owned = await call(`/store/carts/${encodeURIComponent(cartId)}/customer`, "POST");
  if (owned.body.code === "cart_payment_open") redirect(localePath(routes.cart, locale));
  if (owned.status !== 200) failed(locale, routes.accountQuotations, owned);
  const answer = await call(
    `/store/customers/me/quotations/${encodeURIComponent(id)}/accept`,
    "POST",
    {
      cart_id: cartId,
      ...(confirmed !== undefined ? { accept_total: confirmed } : {}),
      ...(contact ? { contact } : {}),
    },
    TIMEOUT_MS,
    contact ? turnstileHeader(form) : {},
  );
  if (answer.status === 200) redirect(localePath(routes.cart, locale));
  const code = typeof answer.body.code === "string" ? answer.body.code : "";
  if (answer.status === 409 && (code === "price_changed" || code === "contact_needed")) {
    return answer;
  }
  if (contact && (answer.status === 429 || isTurnstileFailure(answer.status, answer.body.type))) {
    return answer;
  }
  if (answer.status === 409) {
    back(locale, routes.accountQuotations, {
      error: [
        "quotation_expired",
        "quotation_cancelled",
        "quotation_accepted",
        "quotation_outdated",
        "lines_unavailable",
        "out_of_stock",
      ].includes(code)
        ? code
        : "not_ready",
    });
  }
  failed(locale, routes.accountQuotations, answer);
}

const changesOf = (body: Answer["body"]) => (Array.isArray(body.changes) ? body.changes.length : 0);

/**
 * F-33 "Accept & Order": the quoted package goes into the customer's own cart at today's prices
 * (not a price hold). When anything changed since the quote, the backend answers `price_changed`
 * with both totals: the page shows them and the customer accepts again with today's total.
 */
export async function acceptQuotation(form: FormData): Promise<void> {
  const { body } = await accept(form);
  const locale = localeOf(form);
  const id = idOf(form)!;
  // A lock went out of stock since the quote: the page asks who to call about it.
  if (body.code === "contact_needed") back(locale, routes.accountQuotations, { contact: id });
  back(locale, routes.accountQuotations, {
    confirm: id,
    quoted: String(body.quoted_total ?? ""),
    total: String(body.total ?? ""),
    changes: String(changesOf(body)),
  });
}

export type AcceptState =
  | { status: "idle" | "bot" | "limited" }
  | { status: "invalid"; errors: Record<string, FieldError> }
  | { status: "price"; quoted: number; total: number; changes: number };

/**
 * Accept with the name and mobile for a lock that is out of stock (issue 609). A price change is
 * answered to the form, so what was typed stays there and never goes into the address.
 */
export async function acceptWithContact(_prev: AcceptState, form: FormData): Promise<AcceptState> {
  const read = parseLockContact(form, localeOf(form));
  if (!read.ok) return { status: "invalid", errors: read.errors };
  const { status, body } = await accept(form, read.contact);
  if (body.code === "price_changed") {
    return {
      status: "price",
      quoted: Number(body.quoted_total),
      total: Number(body.total),
      changes: changesOf(body),
    };
  }
  return { status: status === 429 ? "limited" : "bot" };
}

export type SaveState =
  { status: "idle" | "name" | "limit" | "error" } | { status: "saved"; name: string; at: number };

/**
 * The builder's "Save to my account" (Review step, issue 925): the package as the builder has it
 * now (answers and picks from its `?p=` state), saved under a name. The backend prices it (never
 * the browser's prices) and keeps a blocked or incomplete one as a draft. Signed out: to sign-in
 * and back to the same builder link (built from the decoded state, never from the form). The
 * 50-package cap is the backend's 400 `not_allowed`; a link that does not decode is an error.
 */
export async function saveBuilderPackage(_prev: SaveState, form: FormData): Promise<SaveState> {
  const locale = localeOf(form);
  const name = String(form.get("name") ?? "").trim();
  if (!name || name.length > MAX_NAME) return { status: "name" };
  // A link that does not decode is the default state (the same object): never saved silently.
  const state = decodeState(String(form.get("p") ?? ""));
  if (state === DEFAULT_STATE) return { status: "error" };
  // Back to this same builder state after signing in, built here (never from the form).
  const next = `${localePath(`${routes.builder}/cctv`, locale)}?p=${encodeState(state)}`;
  const toSignIn = (): never =>
    redirect(`${localePath(routes.login, locale)}?next=${encodeURIComponent(next)}`);
  if (!(await backendClientHeaders()).authorization) toSignIn();
  const answer = await call("/store/customers/me/packages", "POST", {
    name,
    request: { answers: state.answers, picks: state.picks },
  });
  if (answer.status === 201) return { status: "saved", name, at: Date.now() };
  if (answer.status === 401) toSignIn();
  if (answer.status === 400 && answer.body.type === "not_allowed") return { status: "limit" };
  return { status: "error" };
}

export type EmailQuoteState =
  | { status: "idle" | "no_email" | "email_not_confirmed" | "limit" | "not_ready" | "error" }
  | { status: "sent"; to: string; at: number };

/**
 * "Email me this quote" (Review step, issue 603; owner, 23 Dec 2026): the backend prices the
 * package from its `?p=` state, draws the PDF quote and emails it to the signed-in customer's own
 * account email (the form carries no address). Signed out: to sign-in and back to the same
 * builder link, like Save. The answer names the address masked ("r…@g…").
 */
export async function emailBuilderQuote(
  _prev: EmailQuoteState,
  form: FormData,
): Promise<EmailQuoteState> {
  const locale = localeOf(form);
  const state = decodeState(String(form.get("p") ?? ""));
  if (state === DEFAULT_STATE) return { status: "error" };
  const next = `${localePath(`${routes.builder}/cctv`, locale)}?p=${encodeState(state)}`;
  const toSignIn = (): never =>
    redirect(`${localePath(routes.login, locale)}?next=${encodeURIComponent(next)}`);
  if (!(await backendClientHeaders()).authorization) toSignIn();
  // Longer than the PDF render plus Brevo's 15 s; a retry of the same package within 10 minutes
  // is not emailed twice by the backend (security review, PR 1575).
  const answer = await call(
    "/store/builder/cctv/quote/email",
    "POST",
    { request: { answers: state.answers, picks: state.picks }, locale },
    EMAIL_QUOTE_TIMEOUT_MS,
  );
  if (answer.status === 200 && typeof answer.body.sent_to === "string") {
    return { status: "sent", to: answer.body.sent_to, at: Date.now() };
  }
  if (answer.status === 401) toSignIn();
  if (answer.status === 409) {
    const { code } = answer.body;
    return { status: code === "no_email" || code === "email_not_confirmed" ? code : "not_ready" };
  }
  if (answer.status === 429) return { status: "limit" };
  return { status: "error" };
}
