import { OWN_ROUTES } from "@technova/clients/canonical-target";
import { readConsent, type ConsentChoice } from "./consent.ts";
import { isProductionHost } from "./hosts.ts";

// Meta Pixel (issue 558). Pure helpers shared by the pixel component, the event sender, the relay
// route (app/api/meta/events) and the tests. Written from Meta's own documents, read 24 Dec 2026:
// - base code, `fbq('init')`, `fbq('track')`: https://developers.facebook.com/docs/meta-pixel/get-started
// - standard events and their properties: https://developers.facebook.com/docs/meta-pixel/reference
// - `fbq('consent', 'revoke' | 'grant')`: https://developers.facebook.com/docs/meta-pixel/implementation/gdpr
// - `autoConfig`: https://developers.facebook.com/docs/meta-pixel/advanced
// - `disablePushState` (no automatic page view on client-side navigation; the shop sends its own):
//   https://developers.facebook.com/documentation/meta-pixel/implementation/tag_spa
// - `eventID` and de-duplication with the Conversions API:
//   https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events

/** Same pattern as the backend's `meta` connector (lib/meta-capi.ts). */
export const META_PIXEL_ID = /^\d{10,20}$/;

/** The pixel id from the storefront settings, or null when none is saved or it is not an id. */
export function metaPixelId(
  analytics: { meta_pixel_id?: string | null } | null | undefined,
): string | null {
  const id = analytics?.meta_pixel_id;
  return id && META_PIXEL_ID.test(id) ? id : null;
}

/**
 * Which banner text (messages `consent.*`) says what the shop runs: Google Analytics only, both,
 * or the Meta Pixel only. The banner must name Meta before Accept can count as consent to it.
 */
export function consentTextKeys(ga4: string | null, pixel: string | null) {
  if (!pixel) return { text: "text", textShort: "textShort" } as const;
  return ga4
    ? ({ text: "textAds", textShort: "textAdsShort" } as const)
    : ({ text: "textMeta", textShort: "textMetaShort" } as const);
}

export const PIXEL_SCRIPT = "https://connect.facebook.net/en_US/fbevents.js";

/**
 * The visitor's answer to a banner that named Meta. Separate from `tn_consent`: an Accept given
 * while the banner spoke of Google Analytics only is not consent to advertising measurement, so
 * such a visitor is asked again once the shop sets a pixel up.
 */
export const MARKETING_KEY = "tn_consent_ads";

type Store = Pick<Storage, "getItem" | "setItem">;

export function readMarketing(store: Store | undefined): ConsentChoice | null {
  try {
    const v = store?.getItem(MARKETING_KEY);
    return v === "granted" || v === "denied" ? v : null;
  } catch {
    return null;
  }
}

export function writeMarketing(store: Store | undefined, choice: ConsentChoice): void {
  try {
    store?.setItem(MARKETING_KEY, choice);
  } catch {
    // Private mode or blocked storage: no pixel on this page view.
  }
}

/**
 * A Reject where the banner does not name Meta (the shop removed its pixel id) takes back an
 * earlier Accept of Meta too: no answer is left, so a banner that names Meta again asks again.
 */
export function forgetMarketing(store: Pick<Storage, "removeItem"> | undefined): void {
  try {
    store?.removeItem(MARKETING_KEY);
  } catch {
    // Blocked storage: nothing was saved.
  }
}

/** Meta may run: the visitor accepted a banner that named it and has not rejected cookies since. */
export const marketingGranted = (store: Store | undefined): boolean =>
  readConsent(store) === "granted" && readMarketing(store) === "granted";

// Every event the pixel sends carries the page's full address and `document.referrer`, and no
// setting of the pixel changes that. So it runs only where both are known to hold nothing about
// the shopper: an allowlist, so a new page or query parameter is closed until it is listed here.

/** The shop's own routes the pixel may run on. Category and product paths are not own routes. */
const PIXEL_ROUTES = new Set([
  "brand",
  "brands",
  "campaign",
  "cart",
  "contact",
  "corporate-sales",
  "deals",
  "guides",
  "offers",
  "order-confirmed",
  "package-builder",
  "price-list",
  "stores",
]);
const OWN = new Set<string>(OWN_ROUTES);

/**
 * The query parameters an address may have, and what each may look like: ad click ids, campaign
 * tags, and the listings' sort, page and filters (lib/catalog).
 */
const PIXEL_PARAMS: readonly [key: RegExp, value: RegExp][] = [
  [/^(?:fbclid|gclid|gbraid|wbraid|msclkid|ttclid)$/, /^[\w-]{1,500}$/],
  // Google Ads' own numbers for the ad's source and campaign.
  [/^gad_source$/, /^\d{1,2}$/],
  [/^gad_campaignid$/, /^\d{6,20}$/],
  [/^utm_[a-z_]{1,20}$/, /^[\w .,|+-]{0,60}$/],
  [/^attr_[a-z0-9_]{1,40}$/, /^[\w .,|+-]{0,60}$/],
  [/^(?:page|upto|limit|in_stock|price_min|price_max)$/, /^\d{1,9}$/],
  [/^(?:sort|view)$/, /^[a-z_]{1,20}$/],
  [/^brand$/, /^[a-z0-9-]{1,80}$/],
];

/**
 * Looks like an email address, a Bangladesh mobile number (however it is spaced, in either
 * script's digits, with or without its first 0) or a signed token, or is still encoded after one
 * decoding. An ad id is a longer run of digits, so it passes.
 *
 * The number is looked for in the text as it is, where a separator sets it apart from digits in
 * front (`sms_2026_01712345678`), also with separators inside, and in the text without separators.
 */
const PHONE = /(?<!\d)(?:(?:00)?88)?0?1[3-9]\d{8}(?!\d)/;
const SPACED_PHONE = /(?<!\d)(?:(?:00)?88)?01[3-9](?:[^\p{L}\p{N}]*\d){8}(?!\d)/u;

function isPersonal(raw: string): boolean {
  const value = raw.normalize("NFKC").replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x9e6));
  return (
    /[@%]|eyJ/.test(value) ||
    PHONE.test(value) ||
    SPACED_PHONE.test(value) ||
    PHONE.test(value.replace(/[^\p{L}\p{N}]/gu, ""))
  );
}

/** A section of the page (#reviews), or the chosen variant (lib/catalog/variants.ts). */
const PIXEL_HASH = /^(?:#[a-z-]{1,40}|#variant=variant_[0-9A-HJKMNP-TV-Z]{26})?$/;

/** The path is a page the pixel may run on; `locale` prefix allowed. */
export function isPixelPath(pathname: string): boolean {
  const segments = pathname
    .replace(/^\/[a-z]{2}(?=\/|$)/, "")
    .split("/")
    .filter(Boolean);
  const [first] = segments;
  return (
    segments.every((s) => /^[a-z0-9-]{1,150}$/.test(s) && !isPersonal(s)) &&
    (!first || !OWN.has(first) || PIXEL_ROUTES.has(first))
  );
}

const isPixelQuery = (search: URLSearchParams) =>
  [...search].every(
    ([key, value]) =>
      PIXEL_PARAMS.some(([k, v]) => k.test(key) && v.test(value)) &&
      !isPersonal(key) &&
      !isPersonal(value),
  );

/**
 * Whether nothing in the page's address or its referrer is about the shopper. The referrer may
 * also be the bare checkout (the order confirmation's), or another site without any path.
 */
export function isPixelAddress(href: string, referrer: string): boolean {
  try {
    const url = new URL(href);
    if (!isPixelPath(url.pathname) || !isPixelQuery(url.searchParams)) return false;
    if (!PIXEL_HASH.test(url.hash)) return false;
    if (!referrer) return true;
    const from = new URL(referrer);
    if (from.host !== url.host) return /^\/?$/.test(from.pathname) && !from.search;
    return (
      isPixelQuery(from.searchParams) &&
      (isPixelPath(from.pathname) ||
        /^(?:\/[a-z]{2})?\/checkout(?:\/payment\/return)?\/?$/.test(from.pathname))
    );
  } catch {
    return false;
  }
}

/**
 * The pixel may run only with a valid id, on a production domain (never staging, previews or
 * localhost), on an address that says nothing about the shopper (isPixelAddress), and after the
 * visitor accepted a banner that named Meta. Anything else: no script, no cookie, no request.
 */
export function shouldLoadPixel(
  id: string | null | undefined,
  href: string | null | undefined,
  referrer: string,
  domains: readonly string[],
  granted: boolean,
): id is string {
  return (
    !!id &&
    META_PIXEL_ID.test(id) &&
    granted &&
    !!href &&
    isPixelAddress(href, referrer) &&
    isProductionHost(new URL(href).host, domains)
  );
}

export interface MetaContent {
  id: string;
  quantity: number;
}

export interface MetaEvent {
  /** Meta's standard event name. */
  name: string;
  params: Record<string, unknown>;
  /** The id both copies carry (`eventID` in the browser, `event_id` on the server). */
  eventId: string;
  /** Also sent from the server (Conversions API): the events that show a shopper's intent. */
  server: boolean;
}

const SERVER_EVENTS = new Set(["AddToCart", "Lead", "Purchase"]);

/** The id both copies of a purchase carry: one per order number (backend: purchaseEventId). */
export const purchaseEventId = (transactionId: string) => `purchase.${transactionId}`;

const contentsOf = (items: unknown): MetaContent[] =>
  (Array.isArray(items) ? items : [])
    .map((i: { item_id?: unknown; quantity?: unknown }) => ({
      id: typeof i?.item_id === "string" ? i.item_id : "",
      quantity: typeof i?.quantity === "number" && i.quantity >= 1 ? Math.trunc(i.quantity) : 1,
    }))
    .filter((c) => /^[\w-]{1,64}$/.test(c.id));

const money = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;

/** Product ids, quantities and the value in BDT: the same facts the GA4 event carries. */
function productParams(ga: Record<string, unknown>, opts: { type?: boolean; count?: boolean }) {
  const contents = contentsOf(ga.items);
  const value = money(ga.value);
  return {
    ...(contents.length
      ? {
          content_ids: contents.map((c) => c.id),
          contents,
          ...(opts.type ? { content_type: "product" } : {}),
          ...(opts.count ? { num_items: contents.reduce((n, c) => n + c.quantity, 0) } : {}),
        }
      : {}),
    ...(value !== undefined ? { value, currency: "BDT" } : {}),
  };
}

/**
 * The Meta standard event for one of the shop's GA4 events (components/analytics/track.ts sends
 * both from the same call), or null for the others. Search and the checkout's events have none: the
 * pixel does not run on those pages (isPixelAddress). Only product ids, quantities and amounts go
 * out: never a name, phone, email, address or search text.
 */
export function metaEvent(
  gaName: string,
  ga: Record<string, unknown>,
  newId: () => string,
): MetaEvent | null {
  const make = (name: string, params: Record<string, unknown>, id?: string): MetaEvent => ({
    name,
    params,
    eventId: id ?? `${name}.${newId()}`,
    server: SERVER_EVENTS.has(name),
  });
  switch (gaName) {
    case "view_item":
      return make("ViewContent", productParams(ga, { type: true }));
    case "add_to_cart":
      return make("AddToCart", productParams(ga, { type: true }));
    case "purchase": {
      const id = typeof ga.transaction_id === "string" ? ga.transaction_id : "";
      if (!/^[\w-]{1,40}$/.test(id)) return null;
      return make("Purchase", productParams(ga, { type: true, count: true }), purchaseEventId(id));
    }
    case "generate_lead":
      return make("Lead", {});
    case "sign_up":
      return make("CompleteRegistration", {});
    default:
      return null;
  }
}

/** What the browser posts to the shop's relay for a server event (app/api/meta/events). */
export interface RelayBody {
  /** The visitor accepted a banner that named Meta; the relay refuses a body without it. */
  consent: "granted";
  name: string;
  id: string;
  /** The page's path, without its query. */
  path: string;
  value?: number;
  contents?: MetaContent[];
}

export function relayBody(e: MetaEvent, pathname: string): RelayBody | null {
  if (!e.server) return null;
  const value = money(e.params.value);
  const contents = e.params.contents as MetaContent[] | undefined;
  return {
    consent: "granted",
    name: e.name,
    id: e.eventId,
    path: pathname,
    // A purchase's amounts come from the order on the server, never from the browser.
    ...(e.name !== "Purchase" && value !== undefined ? { value } : {}),
    ...(e.name !== "Purchase" && contents?.length ? { contents } : {}),
  };
}

const EVENT_ID = /^[\w.-]{8,80}$/;

/**
 * The relay's check of what a browser sent: a known server event, a visitor who consented, a
 * page the pixel may run on and plain numbers. Unknown fields are dropped; anything off gives null.
 */
export function parseRelayBody(raw: unknown): RelayBody | null {
  const b = (raw ?? {}) as Record<string, unknown>;
  if (b.consent !== "granted") return null;
  if (typeof b.name !== "string" || !SERVER_EVENTS.has(b.name)) return null;
  if (typeof b.id !== "string" || !EVENT_ID.test(b.id)) return null;
  if (
    typeof b.path !== "string" ||
    b.path.length > 300 ||
    !b.path.startsWith("/") ||
    !isPixelPath(b.path)
  )
    return null;
  const value = money(b.value);
  const contents = Array.isArray(b.contents)
    ? b.contents
        .slice(0, 100)
        .map((c: { id?: unknown; quantity?: unknown }) => ({
          id: typeof c?.id === "string" ? c.id : "",
          quantity: typeof c?.quantity === "number" ? Math.trunc(c.quantity) : 0,
        }))
        .filter((c) => /^[\w-]{1,64}$/.test(c.id) && c.quantity >= 1 && c.quantity <= 100_000)
    : [];
  return {
    consent: "granted",
    name: b.name,
    id: b.id,
    path: b.path,
    ...(value !== undefined && value <= 1_000_000_000 ? { value } : {}),
    ...(contents.length ? { contents } : {}),
  };
}

/** The pixel's own first-party cookies; only a well-formed value is passed on to Meta. */
export const FB_COOKIE = /^fb\.\d\.\d{10,16}\.[\w-]{1,500}$/;
