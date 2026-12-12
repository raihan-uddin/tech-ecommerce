"use server";

import { backendClientHeaders } from "../backend-headers.ts";
import { medusa } from "../medusa.ts";
import {
  parsePriceAlert,
  parseProductRequest,
  parseStockAlert,
  type FieldError,
} from "../demand.ts";

// Server actions for Notify me and Request this product, posting to the backend's demand store
// routes (#685). They always answer 201 {ok: true} (no request number, so nothing can be
// enumerated). When a route is missing or Medusa is down, the shopper gets an error that points
// to calling the shop instead of a silent failure.

export interface DemandState {
  status: "idle" | "sent" | "invalid" | "failed";
  errors?: Record<string, FieldError>;
  /** Sent request: the number the shopper gave, for "we'll call 01…". */
  phone?: string;
  /** Sent price alert: the price the shopper asked about. */
  amount?: number;
}

/** Bots fill every field; people never see this one. The backend checks it too. */
const HONEYPOT = "website";

async function post(path: string, body: object): Promise<boolean> {
  try {
    // The shopper's IP (per-shopper rate limit) and customer session, not the server's.
    const res = await medusa().client.fetch<{ ok?: boolean }>(path, {
      method: "POST",
      body,
      headers: await backendClientHeaders(),
    });
    return res?.ok === true;
  } catch (err) {
    console.error(`demand POST ${path} failed`, err);
    return false;
  }
}

export async function notifyMe(_prev: DemandState, form: FormData): Promise<DemandState> {
  if (form.get(HONEYPOT)) return { status: "sent" };
  const parsed = parseStockAlert(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  return (await post("/store/demand/alerts", parsed.body))
    ? { status: "sent" }
    : { status: "failed" };
}

/** Price alert from the product page (issue 905). */
export async function setPriceAlert(_prev: DemandState, form: FormData): Promise<DemandState> {
  const parsed = parsePriceAlert(form);
  if (form.get(HONEYPOT))
    return { status: "sent", amount: parsed.ok ? parsed.body.target_amount : 0 };
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  return (await post("/store/demand/price-alerts", parsed.body))
    ? { status: "sent", amount: parsed.body.target_amount }
    : { status: "failed" };
}

export async function requestProduct(_prev: DemandState, form: FormData): Promise<DemandState> {
  if (form.get(HONEYPOT)) return { status: "sent" };
  const parsed = parseProductRequest(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  if (!(await post("/store/demand/requests", parsed.body))) return { status: "failed" };
  // "Also notify me when it's back": a stock alert too, when there is a variant and an email.
  const { variant_id, email, phone, locale } = parsed.body;
  if (form.get("also_notify") && variant_id && email) {
    await post("/store/demand/alerts", { variant_id, email, ...(phone ? { phone } : {}), locale });
  }
  return { status: "sent", ...(phone ? { phone } : {}) };
}
