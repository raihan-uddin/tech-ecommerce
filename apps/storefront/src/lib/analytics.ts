// GA4 ecommerce events (issue 552). Pure builders for the event parameters, shared by the client
// components that send them (components/analytics/track.ts, TrackEvent.tsx) and by the tests.
//
// - `item_id` is the Medusa product id: the same `id` as the Merchant Center feed (lib/feeds.ts),
//   so GA4 and Merchant Center can be linked, and the same on every event (cards, cart and order
//   lines all carry it; a SKU is not on the cards).
// - Prices are BDT in whole taka, as the Store API sends them.
// - Only product facts and fixed words go out: never an address, phone, email or name of the
//   shopper. A search term is trimmed and capped, and one that looks like a phone number or an
//   email is not sent.

import type { CartLineView } from "./cart-view.ts";
import type { CardProduct } from "./catalog/products.ts";

export const CURRENCY = "BDT";

/** Most items one list event carries; GA4 accepts 200, but a smaller payload is plenty. */
export const LIST_MAX = 30;

export interface GaItem {
  item_id: string;
  item_name: string;
  item_brand?: string;
  item_category?: string;
  item_category2?: string;
  item_category3?: string;
  item_category4?: string;
  item_category5?: string;
  item_variant?: string;
  item_list_id?: string;
  item_list_name?: string;
  index?: number;
  price?: number;
  quantity?: number;
}

export interface GaList {
  /** Short fixed id such as "category", "search", "home_featured", "brand", "deals". */
  id: string;
  /** Readable list name: the category or brand name, "Search results", "Featured". */
  name: string;
}

const money = (n: unknown): number | undefined =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;

const text = (s: unknown, max = 100): string | undefined => {
  if (typeof s !== "string") return undefined;
  const t = s.replace(/\s+/g, " ").trim().slice(0, max);
  return t || undefined;
};

/** `item_category` … `item_category5` from the category trail, top level first. */
export function categoryParams(trail: readonly string[] | undefined): Partial<GaItem> {
  const names = (trail ?? []).map((n) => text(n)).filter((n): n is string => !!n);
  const keys = [
    "item_category",
    "item_category2",
    "item_category3",
    "item_category4",
    "item_category5",
  ] as const;
  const out: Partial<GaItem> = {};
  names.slice(0, keys.length).forEach((n, i) => (out[keys[i]!] = n));
  return out;
}

/** Drops undefined fields, so the payload stays small and equal-shaped in tests. */
function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/**
 * A product card in a list. Call-for-price cards (price null) have no price. Always the English
 * name, so one product is one item in the reports of both languages.
 */
export function itemFromCard(p: CardProduct, list?: GaList, index?: number): GaItem {
  return clean({
    item_id: p.id,
    item_name: text(p.titleEn ?? p.title, 150) ?? p.id,
    item_list_id: list?.id,
    item_list_name: list ? text(list.name) : undefined,
    index,
    price: money(p.price),
  });
}

/** The product page's product. */
export function itemFromProduct(p: {
  id: string;
  title: string;
  brand?: string | null | undefined;
  categories?: readonly string[] | undefined;
  variant?: string | null | undefined;
  price?: number | null | undefined;
}): GaItem {
  return clean({
    item_id: p.id,
    item_name: text(p.title, 150) ?? p.id,
    item_brand: text(p.brand),
    ...categoryParams(p.categories),
    item_variant: text(p.variant),
    price: money(p.price),
  });
}

/** A cart line (cart, drawer, checkout). `quantity` overrides the line's (an add or a removal). */
export function itemFromLine(l: CartLineView, quantity = l.quantity): GaItem {
  return clean({
    item_id: l.productId || l.variantId,
    item_name: text(l.title, 150) ?? l.productId,
    item_variant: text(l.variantTitle),
    price: money(l.unitPrice),
    quantity,
  });
}

/** An order line as the Store API sends it (only the fields read here). */
export interface OrderLineLike {
  product_id?: string | null;
  variant_id?: string | null;
  product_title?: string | null;
  title?: string | null;
  variant_title?: string | null;
  unit_price?: number | null;
  quantity?: number | null;
}

export function itemFromOrderLine(i: OrderLineLike): GaItem {
  const id = i.product_id || i.variant_id || "";
  const variant =
    i.variant_title && i.variant_title !== "Default" && i.variant_title !== i.product_title
      ? i.variant_title
      : undefined;
  return clean({
    item_id: id,
    item_name: text(i.product_title ?? i.title, 150) ?? id,
    item_variant: text(variant),
    price: money(i.unit_price),
    quantity: typeof i.quantity === "number" ? i.quantity : undefined,
  });
}

const sumValue = (items: readonly GaItem[]) =>
  Math.round(items.reduce((s, i) => s + (i.price ?? 0) * (i.quantity ?? 1), 0) * 100) / 100;

/**
 * `view_item_list`: the first LIST_MAX cards, each with its list and position. `currency`: the
 * cards carry a price, and GA4 reads item prices in the event's currency.
 */
export function viewItemListParams(products: readonly CardProduct[], list: GaList) {
  return {
    currency: CURRENCY,
    item_list_id: list.id,
    item_list_name: text(list.name) ?? list.id,
    items: products.slice(0, LIST_MAX).map((p, i) => itemFromCard(p, list, i)),
  };
}

/** `select_item`: one card of a list. */
export function selectItemParams(item: GaItem, list: GaList) {
  return {
    currency: CURRENCY,
    item_list_id: list.id,
    item_list_name: text(list.name) ?? list.id,
    items: [item],
  };
}

/** `view_item`, `add_to_cart`, `remove_from_cart`: the items and their value. */
export function itemsParams(items: readonly GaItem[]) {
  return { currency: CURRENCY, value: sumValue(items), items: [...items] };
}

/**
 * `view_cart`, `begin_checkout`, `add_shipping_info`, `add_payment_info`: the cart's lines with
 * the cart's own value (items after any coupon) and the coupon code.
 */
export function cartParams(cart: {
  items: readonly CartLineView[];
  subtotal: number;
  coupon?: string | undefined;
}) {
  return clean({
    currency: CURRENCY,
    value: money(cart.subtotal) ?? 0,
    coupon: text(cart.coupon, 64),
    items: cart.items.map((l) => itemFromLine(l)),
  });
}

/**
 * The line an Add to Cart touched and how much it added: the cart after the add holds the
 * line's new quantity, the action reports the quantity before. Nothing when the line is unknown.
 */
export function addedItem(
  cart: { items: readonly CartLineView[] },
  added: { lineId: string; previousQuantity: number } | undefined,
): GaItem | null {
  if (!added) return null;
  const line = cart.items.find((l) => l.id === added.lineId);
  if (!line) return null;
  const quantity = line.quantity - added.previousQuantity;
  return quantity > 0 ? itemFromLine(line, quantity) : null;
}

/** The order as the Store API sends it, for `purchase` (only the fields read here). */
export interface OrderLike {
  id: string;
  display_id?: number | null;
  item_total?: number | null;
  shipping_total?: number | null;
  tax_total?: number | null;
}

/**
 * `purchase` from the order the backend returned (server-confirmed, issue 552). `transaction_id`
 * is the order number staff and the shopper see; GA4 also drops a repeated transaction_id.
 * `value` is the items after any coupon (VAT included), without delivery and the online-payment
 * fee: pass the order's lines without the fee line (withoutPaymentFee).
 */
export function purchaseParams(
  order: OrderLike,
  opts: { coupon?: string | undefined; items: readonly OrderLineLike[]; fee?: number },
) {
  const items = opts.items.map(itemFromOrderLine).filter((i) => i.item_id);
  // `item_total` counts the online-payment fee line (issue 494): it is no product, so it is taken off.
  const itemTotal = money(order.item_total);
  return clean({
    transaction_id: order.display_id ? String(order.display_id) : order.id,
    currency: CURRENCY,
    value:
      itemTotal !== undefined ? Math.max(0, itemTotal - (money(opts.fee) ?? 0)) : sumValue(items),
    shipping: money(order.shipping_total),
    tax: money(order.tax_total) || undefined,
    coupon: text(opts.coupon, 64),
    items,
  });
}

/** Looks like a phone number or an email: personal data, never sent as a search term. */
const PERSONAL = /@|\d{7,}/;

/** `search`: the shopper's query, trimmed and capped; null when empty or personal. */
export function searchEventParams(
  query: string | null | undefined,
): { search_term: string } | null {
  const term = text(query, 100);
  if (!term || PERSONAL.test(term.replace(/[\s()+-]/g, ""))) return null;
  return { search_term: term };
}

/** The once-only key that keeps `purchase` to one event per order in this browser. */
export const purchaseOnceKey = (transactionId: string) => `purchase:${transactionId}`;

/**
 * The product path a card link points to without the locale prefix: `/bn/foo` and `/foo` are the
 * same product (select_item matches a clicked link to its card this way).
 */
export function localeFreePath(pathname: string): string {
  const p = pathname.replace(/\/+$/, "") || "/";
  return p === "/bn" ? "/" : p.startsWith("/bn/") ? p.slice(3) : p;
}

/**
 * A cart line's quantity changed from `before` to `after` (0 = removed): `add_to_cart` for a rise,
 * `remove_from_cart` for a fall, with the difference as the quantity. Nothing when equal.
 */
export function lineChangeEvent(
  line: CartLineView,
  before: number,
  after: number,
): { name: "add_to_cart" | "remove_from_cart"; params: ReturnType<typeof itemsParams> } | null {
  const diff = after - before;
  if (!diff || !Number.isFinite(diff)) return null;
  return {
    name: diff > 0 ? "add_to_cart" : "remove_from_cart",
    params: itemsParams([itemFromLine(line, Math.abs(diff))]),
  };
}

/**
 * sign_up / login (issue 552). Both finish with a server redirect, so the page that sent the form
 * never sees the success: the server sets this short-lived cookie (no customer data, only the
 * event and how) and the next page sends the event and deletes it (components/analytics/TrackAuth).
 */
export const AUTH_EVENT_COOKIE = "tn_ga_auth";
export type AuthEventName = "login" | "sign_up";
export type AuthMethod = "password" | "google";

export const authEventValue = (name: AuthEventName, method: AuthMethod) => `${name}.${method}`;

export function parseAuthEvent(
  raw: string | undefined | null,
): { name: AuthEventName; params: { method: AuthMethod } } | null {
  const m = /^(login|sign_up)\.(password|google)$/.exec(raw ?? "");
  return m ? { name: m[1] as AuthEventName, params: { method: m[2] as AuthMethod } } : null;
}

// Package Builder events (issue 569, part C1). Only fixed words, step numbers, counts and the
// package total go out: never the picked products, an answer, a name, phone or email.

export type BuilderKind = "cctv" | "quick_quote";

/** `builder_start`: the first change on the builder or Quick quote (once a day per browser). */
export const builderStartParams = (kind: BuilderKind) => ({ type: kind });

/** The `once` key of `builder_start`: a reload the same day is not a second start. */
export const builderStartOnceKey = (kind: BuilderKind, day: string) =>
  `builder_start:${kind}:${day}`;

/** `builder_step`: the step (1-based) the shopper moved to. */
export const builderStepParams = (step: number) => ({ step: Math.trunc(step), type: "cctv" });

const count = (n: unknown): number =>
  typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;

/** `builder_add_to_cart` and `quick_quote_complete`: the package total and how many lines it has. */
export const builderPackageParams = (totalValue: number, lines: number) => ({
  value: money(totalValue) ?? 0,
  currency: CURRENCY,
  item_count: count(lines),
});

/** `quote_pdf_download`: the quote's total, nothing about what is in it. */
export const quotePdfParams = (totalValue: number) => ({
  type: "cctv",
  value: money(totalValue) ?? 0,
  currency: CURRENCY,
});

/** `share_link_create` (issue 600) and `site_survey_request` (issue 610): fixed words only. */
export const builderShareParams = () => ({ type: "cctv" });
export const siteSurveyParams = () => ({ type: "cctv" });
