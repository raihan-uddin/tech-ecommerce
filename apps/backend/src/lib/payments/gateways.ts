import { BigNumber } from "@medusajs/framework/utils";
import type { BigNumberInput } from "@medusajs/framework/types";

/**
 * Online payment gateways (#491). `slug` is the connector in the integrations store (keys and
 * the on/off switch), `provider_id` the Medusa payment provider, `code` what the storefront
 * shows. A gateway is offered only while its connector is switched on with every key saved.
 * `name` is what staff read. `marks` are the footer's "We accept" marks the gateway stands for (issue 945; names from
 * `PAYMENT_MARKS` in @technova/clients/settings); `card_gateway` is its name in the footer's
 * "secured by …" line, for a gateway that takes cards.
 */
export const GATEWAYS = [
  {
    slug: "sslcommerz",
    name: "SSLCOMMERZ",
    provider_id: "pp_sslcommerz_default",
    code: "sslcommerz",
    marks: ["visa", "mastercard", "amex"],
    card_gateway: "SSLCOMMERZ",
  },
  {
    slug: "bkash",
    name: "bKash",
    provider_id: "pp_bkash_default",
    code: "bkash",
    marks: ["bkash"],
    card_gateway: null,
  },
  {
    slug: "nagad",
    name: "Nagad",
    provider_id: "pp_nagad_default",
    code: "nagad",
    marks: ["nagad"],
    card_gateway: null,
  },
] as const;

export type GatewaySlug = (typeof GATEWAYS)[number]["slug"];

/** Said to the shopper when the chosen gateway is switched off or has no keys. */
export const GATEWAY_UNAVAILABLE = "This payment method is not available.";

export const isGatewayProvider = (providerId: unknown) =>
  GATEWAYS.some((g) => g.provider_id === providerId);

/** The order id this gateway's merchant panel shows for a payment: for the log and for staff. */
export const panelReference = (slug: GatewaySlug, data: Record<string, unknown>) =>
  // Nagad gets its own, shorter order id; the others get our reference.
  String((slug === "nagad" && data.order_id) || data.ref);

/** Gateways answer within 30 s by their own docs; the shopper is waiting, so we stop there. */
export const GATEWAY_TIMEOUT_MS = 30_000;

/**
 * The gateway could not be reached or answered nonsense. The message never holds a URL, key or
 * response body (SSLCOMMERZ takes the store password in the query string).
 */
export class GatewayError extends Error {
  /** What to keep with the payment although the check did not end (gateway-provider.ts `verify`). */
  keep?: Record<string, unknown>;
}
/**
 * The gateway did not answer, or not readably: what was asked may or may not have happened.
 * For a call that moves money this is "outcome unknown", never "not done".
 */
export class GatewayNoAnswer extends GatewayError {}
/**
 * The gateway answered about this one payment, but not whether it is paid: a status or an error code
 * we do not know. Never "not paid"; its other payments can still be asked about (issue 521).
 */
export class GatewayUnclear extends GatewayError {}
/** The gateway refused our keys: it cannot be asked about any payment until they are corrected. */
export class GatewayKeysRefused extends GatewayError {}

/** Far above any real answer (SSLCOMMERZ's list of banks is the longest). */
const MAX_ANSWER_BYTES = 256 * 1024;

async function shortBody(res: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > MAX_ANSWER_BYTES) throw new Error("too long");
    chunks.push(chunk);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * One HTTP call to a gateway; the JSON body whatever the HTTP status. A redirect is not followed
 * (our keys go to the gateway's own address only) and an overlong answer is not read to its end:
 * both are "no answer".
 */
export async function gatewayJson(
  gateway: string,
  url: string,
  init: RequestInit,
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
  } catch {
    throw new GatewayNoAnswer(`${gateway} did not answer`);
  }
  try {
    const body: unknown = JSON.parse(await shortBody(res));
    if (body && typeof body === "object") return body as Record<string, unknown>;
  } catch {
    // not JSON, or too long: handled below
  }
  throw new GatewayNoAnswer(`${gateway} sent an unreadable answer (HTTP ${res.status})`);
}

/**
 * What a shopper is told of a payment that failed (issue 2267): they cancelled it, or it did not go
 * through. Only text hangs on it. Left out when the gateway does not say which.
 */
export type FailedReason = "cancelled" | "failed";

/** The session amount as the gateways want it: "5120.00". */
export const money = (amount: BigNumberInput) => new BigNumber(amount).numeric.toFixed(2);

/** True when the gateway's amount equals ours to the paisa. Anything unparsable is false. */
export function sameAmount(theirs: unknown, ours: string): boolean {
  const a = typeof theirs === "string" || typeof theirs === "number" ? Number(theirs) : NaN;
  return Number.isFinite(a) && Math.round(a * 100) === Math.round(Number(ours) * 100);
}

/**
 * Where the gateway sends the shopper back to. `return` is the storefront page that asks us to
 * verify the payment; `callback` takes a gateway's form POST and forwards to it. Neither carries
 * anything we trust: the payment is always checked with the gateway, server to server.
 */
export function storefrontUrl(locale: unknown, page: "return" | "callback"): string {
  const base = (process.env.STOREFRONT_URL || "http://localhost:3000").replace(/\/+$/, "");
  return `${base}${locale === "bn" ? "/bn" : ""}/checkout/payment/${page}`;
}

/** Medusa's webhook route for a provider, on the public API host; undefined when not set. */
export function webhookUrl(providerId: string): string | undefined {
  const base = process.env.BACKEND_PUBLIC_URL?.replace(/\/+$/, "");
  return base ? `${base}/hooks/payment/${providerId.replace(/^pp_/, "")}` : undefined;
}

/** At most `max` characters that PostgreSQL can store: no half emoji after the cut, no NUL. */
export const cutText = (value: string, max: number) =>
  value.slice(0, max).replace(/\p{Cs}|\0/gu, "");

/** A display string from the shopper for the gateway's page: trimmed, capped, never trusted. */
export const text = (value: unknown, max: number, fallback: string) =>
  (typeof value === "string" && cutText(value.trim(), max)) || fallback.slice(0, max);

/** Like `text`, for an email or a phone number: whole, or the fallback. A part is another one. */
export function whole(value: unknown, max: number, fallback: string) {
  const own = typeof value === "string" ? value.trim() : "";
  return own && cutText(own, max) === own ? own : fallback;
}
