import { belowMinMargin, lowestAllowedPrice } from "@technova/clients/pricing-guard";
import { ApiError } from "./api-state.ts";
import {
  cardForSave,
  cardLimits,
  cardNeeded,
  marginRefusal,
  parseTaka,
  priceBase,
  pricingChanged,
  pricingPath,
  shopPricePath,
  suggestCard,
  type MarginRefusal,
  type Pricing,
} from "./price.ts";
import {
  DEFAULTS,
  overviewPath as listOverviewPath,
  parseParams as parseListParams,
  type ListParams,
} from "./products-list.ts";

/**
 * Catalogue → Prices (issue 2319): prices of many products on one screen. What is in the URL,
 * what the API is asked, and which rows changed. The shop's rules stay on the server: each row
 * saves in one request, POST /admin/variants/:id/shop-price (#2311; call for price off and the
 * card price in the same save, #2350/#2355), or POST /admin/variants/:id/pricing to switch call
 * for price on. The margin flag uses the shared guard (@technova/clients),
 * the same formula as the Price box, only for roles the server sends the cost to.
 *
 * The URL state, the overview request and the paging are the products list's (#382,
 * lib/products-list.ts), without its tabs and stock filter: this screen has no stock yet.
 */
export {
  DEFAULTS,
  PAGE_SIZE,
  isFiltered,
  toSearch,
  type ListParams as Params,
} from "./products-list.ts";

/** At most this many rows go in one Save; the rest stay changed for the next one. */
export const SAVE_MAX = 50;
/** Requests at the same time, while loading rows and while saving. */
export const PARALLEL = 4;
export { MAX_PRICE, type Pricing } from "./price.ts";

/**
 * The list's URL state on this screen: always all products, no stock filter, and of the
 * "Needs work" chips (issue 2367) only No price.
 */
export function parseParams(search: URLSearchParams): ListParams {
  const list = parseListParams(search, false);
  const needs = list.needs.filter((n) => n === "no_price");
  return { ...list, tab: DEFAULTS.tab, stock: "", needs };
}

/**
 * The page's products with their variants, in one request (`variants=true`, issue 2353; the
 * overview sends them only to roles with `prices.view`, as this screen needs).
 */
export function overviewPath(p: ListParams): `/admin/${string}` {
  return `${listOverviewPath(p)}&variants=true`;
}

export type OverviewProduct = { id: string; title: string; thumbnail: string | null };
export type ProductVariants = {
  id: string;
  variants?: { id: string; title: string | null; sku: string | null }[] | null;
};

export type Row = {
  variantId: string;
  productId: string;
  title: string;
  /** The variant's name, when the product has more than one. */
  variant: string | null;
  sku: string | null;
  thumbnail: string | null;
  pricing: Pricing;
};

/** The table's rows: the overview's order, each product's variants in their order. */
export function buildRows(
  products: readonly OverviewProduct[],
  variants: readonly ProductVariants[],
  pricing: ReadonlyMap<string, Pricing>,
): Row[] {
  const byProduct = new Map(variants.map((p) => [p.id, p.variants ?? []]));
  return products.flatMap((p) => {
    const list = byProduct.get(p.id) ?? [];
    return list.flatMap((v) => {
      const info = pricing.get(v.id);
      if (!info) return [];
      return [
        {
          variantId: v.id,
          productId: p.id,
          title: p.title,
          variant: list.length > 1 ? (v.title ?? null) : null,
          sku: v.sku ?? null,
          thumbnail: p.thumbnail,
          pricing: info,
        },
      ];
    });
  });
}

/**
 * What was typed in a row; a field left alone is undefined. `card`/`removeCard`: the card price
 * chosen when the new price no longer fits the current one (null text: the suggestion).
 */
export type Draft = { price?: string; callForPrice?: boolean; card?: string; removeCard?: boolean };

export type RowError = "required" | "whole" | "too_high" | "card";

/** The typed price as whole taka, or the reason it is not one. "" is no price. */
export function parsePrice(text: string): number | RowError | null {
  const value = parseTaka(text);
  if (value === null) return null;
  // Only digits and commas, and still refused: above the maximum.
  if (value === "invalid") return /^\d[\d,]*$/.test(text.trim()) ? "too_high" : "whole";
  return value > 0 ? value : "whole";
}

/**
 * What a row will send: call for price on, or a new price (with call for price off and/or a card
 * price that fits it, null to remove it). Null when nothing changed.
 */
export type Change = { callForPrice?: boolean; amount?: number; card?: number | null };

export function changeOf(row: Row, draft: Draft | undefined): Change | RowError | null {
  if (!draft) return null;
  const cfpNow = row.pricing.call_for_price;
  const cfp = draft.callForPrice ?? cfpNow;
  const out: Change = {};
  if (cfp !== cfpNow) out.callForPrice = cfp;
  if (cfp) return out.callForPrice === undefined ? null : out;
  // Call for price is off: a typed price, or the one there is when it was not switched off now.
  const amount = draft.price === undefined ? row.pricing.amount : parsePrice(draft.price);
  if (typeof amount === "string") return amount;
  // A price cannot be emptied, and switching call for price off needs one.
  if (amount === null)
    return draft.price === undefined && out.callForPrice === undefined ? null : "required";
  if (amount !== row.pricing.amount || out.callForPrice === false) out.amount = amount;
  // The card price must stay between the price and 1.5 × it (#2307): a new one goes with it.
  if (out.amount !== undefined) {
    const card = cardForSave(row.pricing, out.amount, {
      text: draft.card ?? null,
      remove: draft.removeCard ?? false,
    });
    if (card === "invalid") return "card";
    if (card !== undefined) out.card = card;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The card price a row's new price needs, when the current one no longer fits it: the suggestion
 * and the limits, for the row's card field. Null when none is needed.
 */
export function cardFixOf(
  row: Row,
  draft: Draft | undefined,
): { card: number; suggested: number; min: number; max: number } | null {
  if (!draft || (draft.callForPrice ?? row.pricing.call_for_price)) return null;
  const amount = draft.price === undefined ? row.pricing.amount : parsePrice(draft.price);
  const card = row.pricing.card_amount;
  if (typeof amount !== "number" || card === null) return null;
  if (!cardNeeded(card, row.pricing.amount, amount)) return null;
  return { card, suggested: suggestCard(card, row.pricing.amount, amount), ...cardLimits(amount) };
}

/** The lowest price that keeps the margin, when `amount` is below it; else null. */
export function marginFloor(pricing: Pricing, amount: number | undefined): number | null {
  if (amount === undefined) return null;
  const cost = pricing.cost_amount;
  if (typeof cost !== "number" || pricing.min_margin_pct === undefined) return null;
  return belowMinMargin(amount, cost, pricing.min_margin_pct)
    ? lowestAllowedPrice(cost, pricing.min_margin_pct)
    : null;
}

/** Runs `fn` over `items`, `limit` at a time, keeping the order of the results. */
export async function inPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * The one request that saves a row. Call for price on goes to the pricing route (it deletes the
 * cash and card price). A new price goes to the shop-price route with call for price off and the
 * card price in the same save, so a failure leaves the row as it was. Every price save also
 * removes "Price Bangladesh", so customers pay the price typed (as the Price box's default).
 */
export function saveRequest(
  variantId: string,
  change: Change,
  base?: Pricing,
  reason?: string,
): { path: `/admin/${string}`; body: Record<string, unknown> } {
  if (change.callForPrice === true) {
    return { path: pricingPath(variantId), body: { card_amount: null, call_for_price: true } };
  }
  return {
    path: shopPricePath(variantId),
    body: {
      amount: change.amount,
      remove_region: true,
      ...(change.callForPrice === false ? { call_for_price: false } : {}),
      ...(change.card === undefined ? {} : { card_amount: change.card }),
      ...(base ? { expected: priceBase(base) } : {}),
      // The Owner's, for a price below the minimum margin (issue 2435).
      ...(reason ? { below_margin_reason: reason } : {}),
    },
  };
}

/** Why a row was not saved; each has its own sentence (messages.ts PRICE_TABLE.failed). */
export type Failure =
  "forbidden" | "unavailable" | "invalid" | "error" | "conflict" | "card" | MarginRefusal;

/**
 * The reason for a failed request. A 400 on the price save of a row whose card price no longer
 * fits it is the card rule; the API's own text is never shown.
 */
export function failureOf(error: unknown, cardRule = false): Failure {
  if (!(error instanceof ApiError)) return "error";
  const margin = marginRefusal(error);
  if (margin) return margin;
  if (error.state === "forbidden") return "forbidden";
  if (error.state === "unavailable") return "unavailable";
  if (error.state === "conflict") return "conflict";
  if (error.status === 400) return cardRule ? "card" : "invalid";
  return "error";
}

export type RowOutcome =
  | { ok: true; pricing: Pricing }
  | {
      ok: false;
      reason: Failure;
      /** The prices as they are now, when known: the row shows them. */
      pricing: Pricing | null;
    };

/**
 * Saves one row. It first reads the prices again and writes nothing when they changed since the
 * table showed them (the price routes have no stale-write check of their own; as the product
 * screen, lib/price.ts `pricingChanged`). Then one request: it saves all of the row or nothing.
 */
export async function saveRow(
  row: Row,
  change: Change,
  api: {
    get: (path: `/admin/${string}`) => Promise<Pricing>;
    post: (path: `/admin/${string}`, body: Record<string, unknown>) => Promise<Pricing>;
  },
  reason?: string,
): Promise<RowOutcome> {
  let now: Pricing;
  try {
    now = await api.get(pricingPath(row.variantId));
  } catch (error) {
    return { ok: false, reason: failureOf(error), pricing: null };
  }
  if (pricingChanged(row.pricing, now)) return { ok: false, reason: "conflict", pricing: now };
  const req = saveRequest(row.variantId, change, row.pricing, reason);
  try {
    return { ok: true, pricing: await api.post(req.path, req.body) };
  } catch (error) {
    // A refused price save that sent or needed a card price: the card rule.
    const card = now.card_amount;
    const cardRule =
      change.amount !== undefined &&
      change.callForPrice !== true &&
      (change.card !== undefined || (card !== null && cardNeeded(card, now.amount, change.amount)));
    return { ok: false, reason: failureOf(error, cardRule), pricing: now };
  }
}
