"use server";

import { backendClientHeaders } from "../backend-headers.ts";
import { emailConfirmation } from "../email-confirmation.ts";
import { emailPreferences } from "../email-preferences.ts";
import { medusa } from "../medusa.ts";
import {
  parsePriceAlert,
  parseProductRequest,
  parseStockAlert,
  type FieldError,
} from "../demand.ts";
import { isTurnstileFailure, turnstileHeader } from "../turnstile.ts";

// Server actions for Notify me and Request this product, posting to the backend's demand store
// routes (#685). They always answer 201 {ok: true} (no request number, so nothing can be
// enumerated). When a route is missing or Medusa is down, the shopper gets an error that points
// to calling the shop instead of a silent failure.

/** `to`: the account's own address, when another one was typed. */
export type AlertOwn = { to: string } | "unconfirmed" | "off";

export interface DemandState {
  status: "idle" | "sent" | "invalid" | "failed" | "bot";
  errors?: Record<string, FieldError>;
  /** Sent request: the number the shopper gave, for "we'll call 01…". */
  phone?: string;
  /** Sent price alert: the price the shopper asked about. */
  amount?: number;
  /** Sent alert of a signed-in customer: where it goes, or why it waits. See `owned`. */
  own?: AlertOwn;
}

/** Bots fill every field; people never see this one. The backend checks it too. */
const HONEYPOT = "website";

/** "sent", "bot" (the Turnstile check failed, #34) or "failed". */
async function post(path: string, body: object, form: FormData): Promise<DemandState["status"]> {
  try {
    // The shopper's IP (per-shopper rate limit) and customer session, not the server's.
    const res = await medusa().client.fetch<{ ok?: boolean }>(path, {
      method: "POST",
      body,
      headers: { ...(await backendClientHeaders()), ...turnstileHeader(form) },
    });
    return res?.ok === true ? "sent" : "failed";
  } catch (err) {
    const { status, message } = err as { status?: number; message?: string };
    if (isTurnstileFailure(status, message)) return "bot";
    console.error(`demand POST ${path} failed`, err);
    return "failed";
  }
}

/**
 * The backend emails a signed-in customer's alert to the account's own address, whatever was
 * typed (issue 1718), once it is confirmed (issue 1588) and while alert emails are not turned off
 * for it. The shopper is told so.
 */
async function owned(status: DemandState["status"], email: string): Promise<{ own?: AlertOwn }> {
  const own = status === "sent" ? await alertAccount() : null;
  if (!own) return {};
  const same = typeof own !== "string" && own.to.toLowerCase() === email.toLowerCase();
  return same ? {} : { own };
}

/**
 * Where the signed-in customer's alerts go, or why they wait; null for a guest. The alert form
 * asks for it when it opens, so the customer reads it before sending, not after (issue 2141).
 */
export async function alertAccount(): Promise<AlertOwn | null> {
  const account = await emailConfirmation();
  if (!account) return null;
  if (!account.email || !account.confirmed) return "unconfirmed";
  const emails = await emailPreferences();
  if (emails?.confirmed && !emails.topics.alerts) return "off";
  return { to: account.email };
}

export async function notifyMe(_prev: DemandState, form: FormData): Promise<DemandState> {
  if (form.get(HONEYPOT)) return { status: "sent" };
  const parsed = parseStockAlert(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const status = await post("/store/demand/alerts", parsed.body, form);
  return { status, ...(await owned(status, parsed.body.email)) };
}

/** Price alert from the product page (issue 905). */
export async function setPriceAlert(_prev: DemandState, form: FormData): Promise<DemandState> {
  const parsed = parsePriceAlert(form);
  if (form.get(HONEYPOT))
    return { status: "sent", amount: parsed.ok ? parsed.body.target_amount : 0 };
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const status = await post("/store/demand/price-alerts", parsed.body, form);
  return status === "sent"
    ? { status, amount: parsed.body.target_amount, ...(await owned(status, parsed.body.email)) }
    : { status };
}

export async function requestProduct(_prev: DemandState, form: FormData): Promise<DemandState> {
  if (form.get(HONEYPOT)) return { status: "sent" };
  const parsed = parseProductRequest(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const status = await post("/store/demand/requests", parsed.body, form);
  if (status !== "sent") return { status };
  // "Also notify me when it's back": a stock alert too, when there is a variant and an email.
  // Same bot-check token: the backend accepts a verified one once more.
  const { variant_id, email, phone, locale } = parsed.body;
  let own = {};
  if (form.get("also_notify") && variant_id && email) {
    const alert = { variant_id, email, ...(phone ? { phone } : {}), locale };
    own = await owned(await post("/store/demand/alerts", alert, form), email);
  }
  return { status: "sent", ...(phone ? { phone } : {}), ...own };
}
