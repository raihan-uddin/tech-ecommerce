import { isTagFreePath, type ConsentChoice } from "./consent.ts";
import { isProductionHost } from "./hosts.ts";

// Meta Pixel (issue 558). Pure helpers shared by the pixel component, the event sender, the relay
// route (app/api/meta/events) and the tests. Written from Meta's own documents, read 24 Dec 2026:
// - base code, `fbq('init')`, `fbq('track')`: https://developers.facebook.com/docs/meta-pixel/get-started
// - standard events and their properties: https://developers.facebook.com/docs/meta-pixel/reference
// - `fbq('consent', 'revoke' | 'grant')`: https://developers.facebook.com/docs/meta-pixel/implementation/gdpr
// - `autoConfig`: https://developers.facebook.com/docs/meta-pixel/advanced
// - page views on client-side navigation (the pixel's own history listener):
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
 * The pixel may run only with a valid id, on a production domain (never staging, previews or
 * localhost), away from the pages whose URL holds a secret, and after the visitor accepted a
 * banner that named Meta. Anything else: no script, no cookie, no request.
 */
export function shouldLoadPixel(
  id: string | null | undefined,
  host: string | null | undefined,
  domains: readonly string[],
  pathname: string | null | undefined,
  marketing: ConsentChoice | null,
): id is string {
  return (
    !!id &&
    META_PIXEL_ID.test(id) &&
    marketing === "granted" &&
    isProductionHost(host, domains) &&
    !isTagFreePath(pathname)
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

const SERVER_EVENTS = new Set(["AddToCart", "InitiateCheckout", "Lead", "Purchase"]);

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
 * both from the same call), or null for the events Meta has no use for. Only product ids,
 * quantities, amounts and a search term that already passed GA4's personal-data check go out:
 * never a name, phone, email or address.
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
    case "begin_checkout":
      return make("InitiateCheckout", productParams(ga, { count: true }));
    case "add_payment_info":
      return make("AddPaymentInfo", productParams(ga, {}));
    case "purchase": {
      const id = typeof ga.transaction_id === "string" ? ga.transaction_id : "";
      if (!/^[\w-]{1,40}$/.test(id)) return null;
      return make("Purchase", productParams(ga, { type: true, count: true }), purchaseEventId(id));
    }
    case "search":
      return typeof ga.search_term === "string"
        ? make("Search", { search_string: ga.search_term })
        : null;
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
const PATH = /^\/(?!\/)[^\s?#\\]{0,300}$/;

/**
 * The relay's check of what a browser sent: a known server event, a visitor who consented, a
 * path of this site and plain numbers. Unknown fields are dropped; anything off gives null.
 */
export function parseRelayBody(raw: unknown): RelayBody | null {
  const b = (raw ?? {}) as Record<string, unknown>;
  if (b.consent !== "granted") return null;
  if (typeof b.name !== "string" || !SERVER_EVENTS.has(b.name)) return null;
  if (typeof b.id !== "string" || !EVENT_ID.test(b.id)) return null;
  if (typeof b.path !== "string" || !PATH.test(b.path)) return null;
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
