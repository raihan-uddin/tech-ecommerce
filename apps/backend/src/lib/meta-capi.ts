import { createHash } from "node:crypto";
import { z } from "@medusajs/framework/zod";
import { withoutPaymentFee } from "./settings/schemas";
import { normalizeBdMobile } from "./bd-mobile";

/**
 * Meta Conversions API (issue 558): the server copy of a Meta Pixel event, so Meta counts it once
 * (same `event_name` and `event_id` as the browser's) even when the browser's copy is blocked.
 * Pure builders plus one sender; the route (api/store/meta/events) decides when to call them.
 *
 * Written from Meta's own documents, read 24 Dec 2026:
 * - request, `data`, `access_token`, `test_event_code`:
 *   https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api
 * - event fields: https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/server-event
 * - `user_data`, what is hashed and how it is normalised first:
 *   https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters
 * - `fbp` and `fbc`: https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc
 * - de-duplication (48 hours, name + id):
 *   https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events
 */

/** The Graph API version in Meta's own request example on the day this was written. */
export const META_GRAPH_VERSION = "v27.0";
export const META_GRAPH_HOST = "https://graph.facebook.com";

/** A pixel (dataset) id is a number, 15 or 16 digits today. The storefront checks the same. */
export const META_PIXEL_ID = /^\d{10,20}$/;

/** Meta refuses a whole request when one event is older than 7 days. */
export const META_MAX_AGE_SECONDS = 7 * 24 * 3600;

/** `fb.<subdomain index>.<time>.<random number or click id>`: the pixel's own cookies. */
const FB_COOKIE = /^fb\.\d\.\d{10,16}\.[\w-]{1,500}$/;

const shared = {
  /**
   * The visitor accepted cookies on a banner that named Meta. Required: a call without it is
   * refused here too, so a caller that forgets the consent check sends nothing (fail closed).
   */
  consent: z.literal("granted"),
  /** The id the browser gave the same event (`eventID`). */
  event_id: z.string().regex(/^[\w.-]{8,80}$/),
  /** The page. Only its path is used: see pinnedSourceUrl. */
  event_source_url: z.url({ protocol: /^https?$/ }).max(500),
  user_agent: z.string().min(1).max(500),
  fbp: z.string().regex(FB_COOKIE).optional(),
  fbc: z.string().regex(FB_COOKIE).optional(),
};

const amounts = {
  /** Items after any coupon, in whole or decimal taka: the same number GA4 gets. */
  value: z.number().min(0).max(1_000_000_000).optional(),
  contents: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[\w-]{1,64}$/),
        quantity: z.number().int().min(1).max(100_000),
      }),
    )
    .max(100)
    .optional(),
};

/**
 * What the storefront server sends for one event. Only the four events that mark a shopper's
 * intent come this way; page and product views stay browser-only (one request per view would
 * load the shop's server for little).
 */
export const MetaEventBody = z.discriminatedUnion("event_name", [
  z.strictObject({
    event_name: z.literal("Purchase"),
    /**
     * From the storefront's httpOnly order cookie, never from the browser's request body. A
     * purchase takes no `value` or `contents`: both are read from this order (purchaseAmounts).
     */
    order_id: z.string().regex(/^[\w-]{1,64}$/),
    ...shared,
  }),
  z.strictObject({
    event_name: z.enum(["AddToCart", "InitiateCheckout", "Lead"]),
    ...shared,
    ...amounts,
  }),
]);
export type MetaEventBody = z.infer<typeof MetaEventBody>;

export type MetaAmounts = { value?: number; contents?: { id: string; quantity: number }[] };

type OrderLine = {
  product_id?: string | null;
  quantity?: unknown;
  unit_price?: unknown;
  metadata?: unknown;
};

/**
 * A purchase's value and contents from the order itself: the order's item total (products after
 * any coupon, without delivery) less the online-payment fee line, which is no product (the number
 * GA4's `purchase` gets), and the product lines.
 */
export function purchaseAmounts(
  order: { item_total?: unknown; items?: readonly (OrderLine | null)[] | null } | null | undefined,
): MetaAmounts {
  const lines = (order?.items ?? []).filter((l): l is OrderLine => !!l);
  const { items, fee } = withoutPaymentFee(lines);
  const value = Math.max(0, (Number(order?.item_total) || 0) - fee);
  const contents = items
    .filter((l) => l.product_id)
    .map((l) => ({
      id: l.product_id!,
      quantity: Math.max(1, Math.round(Number(l.quantity) || 1)),
    }));
  return { value: Math.round(value * 100) / 100, ...(contents.length ? { contents } : {}) };
}

/**
 * The event's page as Meta gets it: the shop's own origin (STOREFRONT_URL) with the caller's
 * path, and never its query or fragment (a reset token, an email in a link). Null when the shop's
 * address is not configured: then nothing is sent.
 */
export function pinnedSourceUrl(raw: string, storefrontUrl: string | undefined): string | null {
  try {
    const origin = new URL(storefrontUrl ?? "").origin;
    return /^https?:/.test(origin) ? `${origin}${new URL(raw).pathname}` : null;
  } catch {
    return null;
  }
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * Email as Meta wants it before hashing: trimmed, lower case. Null for an empty or stand-in
 * address (an erased customer's `…@erased.invalid`).
 */
export function metaEmail(raw: string | null | undefined): string | null {
  const email = raw?.trim().toLowerCase() ?? "";
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && !email.endsWith(".invalid") ? email : null;
}

/**
 * Phone as Meta wants it before hashing: digits only, no leading zero, with the country code
 * (`01712345678` → `8801712345678`). Null unless it is a Bangladesh mobile number.
 */
export function metaPhone(raw: string | null | undefined): string | null {
  const local = raw ? normalizeBdMobile(raw) : null;
  return local ? `880${local.slice(1)}` : null;
}

export type MetaServerEvent = {
  event_name: string;
  event_time: number;
  event_id: string;
  event_source_url: string;
  action_source: "website";
  user_data: Record<string, string | string[]>;
  custom_data?: Record<string, unknown>;
};

/**
 * One Conversions API event. `em` and `ph` (SHA-256, never plain) are added only for a purchase,
 * from the order itself; every other event carries the browser's address, name and pixel cookies
 * only. Nothing else about the shopper goes out: no name, street, city or customer id.
 * `sourceUrl` is the pinned page (pinnedSourceUrl); a purchase's `amounts` come from the order
 * (purchaseAmounts), every other event's from its body.
 */
export function metaServerEvent(
  body: MetaEventBody,
  ctx: {
    sourceUrl: string;
    ip?: string | null;
    eventTime: number;
    email?: string | null;
    phone?: string | null;
    amounts?: MetaAmounts;
  },
): MetaServerEvent {
  const em = metaEmail(ctx.email);
  const ph = metaPhone(ctx.phone);
  const { value, contents }: MetaAmounts =
    body.event_name === "Purchase" ? (ctx.amounts ?? {}) : body;
  const custom: Record<string, unknown> = {};
  if (value !== undefined) {
    custom.currency = "BDT";
    custom.value = value;
  }
  if (contents?.length) {
    custom.content_type = "product";
    custom.content_ids = contents.map((c) => c.id);
    custom.contents = contents;
    if (body.event_name !== "AddToCart") {
      custom.num_items = contents.reduce((n, c) => n + c.quantity, 0);
    }
  }
  return {
    event_name: body.event_name,
    event_time: ctx.eventTime,
    event_id: body.event_id,
    event_source_url: ctx.sourceUrl,
    action_source: "website",
    user_data: {
      client_user_agent: body.user_agent,
      ...(ctx.ip ? { client_ip_address: ctx.ip } : {}),
      ...(body.fbp ? { fbp: body.fbp } : {}),
      ...(body.fbc ? { fbc: body.fbc } : {}),
      ...(em ? { em: [sha256(em)] } : {}),
      ...(ph ? { ph: [sha256(ph)] } : {}),
    },
    ...(Object.keys(custom).length ? { custom_data: custom } : {}),
  };
}

/** The `event_id` both copies of a purchase carry: one per order number. */
export const purchaseEventId = (displayId: number | string) => `purchase.${displayId}`;

export type MetaConfig = { pixel_id: string; access_token: string; test_event_code?: string };

/** The saved `meta` connector as a Conversions API config, or null without a token. */
export function metaConfig(values: Record<string, string> | null | undefined): MetaConfig | null {
  if (!values?.pixel_id || !META_PIXEL_ID.test(values.pixel_id) || !values.access_token) {
    return null;
  }
  return {
    pixel_id: values.pixel_id,
    access_token: values.access_token,
    ...(values.test_event_code ? { test_event_code: values.test_event_code } : {}),
  };
}

/**
 * POST the events to Meta, as form fields like Meta's own example (the token is never in the
 * URL, so it cannot reach an access log). Never throws: a result the caller may log. Meta's own
 * error text is never passed on (its "invalid token" message can repeat the token): only the
 * error's code, type and trace id, and the token is cut out of those too, should it ever appear.
 */
export async function sendMetaEvents(
  cfg: MetaConfig,
  events: MetaServerEvent[],
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number; message?: string }> {
  const form = new URLSearchParams({
    data: JSON.stringify(events),
    access_token: cfg.access_token,
    ...(cfg.test_event_code ? { test_event_code: cfg.test_event_code } : {}),
  });
  try {
    const res = await fetchFn(`${META_GRAPH_HOST}/${META_GRAPH_VERSION}/${cfg.pixel_id}/events`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return { ok: true, status: res.status };
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: unknown; type?: unknown; fbtrace_id?: unknown };
    } | null;
    const e = body?.error;
    const message = [
      typeof e?.code === "number" ? `code ${e.code}` : "",
      typeof e?.type === "string" ? `type ${e.type}` : "",
      typeof e?.fbtrace_id === "string" ? `fbtrace_id ${e.fbtrace_id}` : "",
    ]
      .filter(Boolean)
      .join(", ")
      .split(cfg.access_token)
      .join("[token]")
      .slice(0, 200);
    return { ok: false, status: res.status, ...(message ? { message } : {}) };
  } catch (err) {
    return { ok: false, status: 0, message: err instanceof Error ? err.name : "error" };
  }
}

/** The one log line for an event Meta did not take: the event's name and the result, no more. */
export const metaFailureLine = (
  eventName: string,
  sent: { status: number; message?: string },
  cfg: Pick<MetaConfig, "access_token">,
) =>
  `meta-capi: ${eventName} not accepted (HTTP ${sent.status}${sent.message ? `: ${sent.message}` : ""})`
    .split(cfg.access_token)
    .join("[token]");
