"use server";

import { waitMinutes } from "../auth.ts";
import { backendClientHeaders } from "../backend-headers.ts";
import { serverEnv } from "../env.ts";
import { parseLookup, type GuestTracking, type LookupErrors } from "../orders.ts";
import { isTurnstileFailure, turnstileHeader } from "../turnstile.ts";

// Guest order lookup on /track-order (#710): order number + the phone given at checkout, against
// the backend's POST /store/orders/lookup. One "not found" for every miss (the backend does not
// say which part was wrong), 429 + Retry-After when rate limited. The call carries the shopper's
// IP, so the backend's per-IP limit counts each shopper, not the storefront server.

export type LookupState =
  | { status: "idle" }
  | { status: "invalid"; errors: LookupErrors }
  | { status: "found"; order: GuestTracking }
  | { status: "notFound" }
  | { status: "rate"; minutes: number }
  /** The Turnstile bot check failed (#34). */
  | { status: "bot" }
  | { status: "error" };

export async function lookupOrder(_prev: LookupState, form: FormData): Promise<LookupState> {
  const parsed = parseLookup(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const env = serverEnv();
  const headers = await backendClientHeaders();
  delete headers.authorization; // a lookup by number + phone, whoever is signed in
  try {
    const res = await fetch(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/orders/lookup`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        ...(env.MEDUSA_PUBLISHABLE_KEY
          ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
          : {}),
        ...headers,
        ...turnstileHeader(form),
      },
      body: JSON.stringify(parsed.value),
    });
    if (res.status === 404) return { status: "notFound" };
    if (res.status === 403) {
      const body = (await res.json().catch(() => ({}))) as { type?: unknown };
      if (isTurnstileFailure(403, body.type)) return { status: "bot" };
    }
    if (res.status === 429) {
      return { status: "rate", minutes: waitMinutes(res.headers.get("retry-after")) };
    }
    const order = res.ok ? ((await res.json()) as { order?: GuestTracking }).order : undefined;
    if (!order) throw new Error(`order lookup answered ${res.status}`);
    return { status: "found", order };
  } catch (err) {
    console.error("order lookup failed", err);
    return { status: "error" };
  }
}
