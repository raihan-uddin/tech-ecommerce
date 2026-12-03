"use server";

import { medusa } from "../medusa.ts";
import { parseProductRequest, parseStockAlert, type FieldError } from "../demand.ts";

// Server actions for Notify me and Request this product. They post to the `demand` module's
// store routes (backend #321/#324). Until those routes are live, or when Medusa is down, the
// shopper gets an error that points to the phone number instead of a silent failure.

export interface DemandState {
  status: "idle" | "sent" | "invalid" | "failed";
  errors?: Record<string, FieldError>;
  /** Request number from the backend (e.g. "TME-R-0412"), when it returns one. */
  number?: string;
}

/** Bots fill every field; people never see this one (modules-and-apis: honeypot on public POSTs). */
const HONEYPOT = "website";

async function post(path: string, body: object): Promise<Record<string, unknown> | null> {
  try {
    return await medusa().client.fetch<Record<string, unknown>>(path, { method: "POST", body });
  } catch (err) {
    console.error(`demand POST ${path} failed`, err);
    return null;
  }
}

export async function notifyMe(_prev: DemandState, form: FormData): Promise<DemandState> {
  if (form.get(HONEYPOT)) return { status: "sent" };
  const parsed = parseStockAlert(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  return (await post("/store/stock-alerts", parsed.body))
    ? { status: "sent" }
    : { status: "failed" };
}

export async function requestProduct(_prev: DemandState, form: FormData): Promise<DemandState> {
  if (form.get(HONEYPOT)) return { status: "sent" };
  const parsed = parseProductRequest(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const res = await post("/store/product-requests", parsed.body);
  if (!res) return { status: "failed" };
  // "Also notify me when it's back": a stock alert too, when there is a variant and an email.
  const { variant_id, email, phone } = parsed.body;
  if (form.get("also_notify") && variant_id && email) {
    await post("/store/stock-alerts", { variant_id, email, phone, channels: ["email"] });
  }
  const request = res.product_request as { number?: unknown } | undefined;
  return {
    status: "sent",
    ...(typeof request?.number === "string" ? { number: request.number } : {}),
  };
}
