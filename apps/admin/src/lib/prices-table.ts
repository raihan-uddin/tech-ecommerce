import { belowMinMargin, lowestAllowedPrice } from "@technova/clients/pricing-guard";
import { ApiError } from "./api-state.ts";
import {
  cardRefused,
  parseTaka,
  pricingChanged,
  pricingPath,
  shopPricePath,
  type Pricing,
} from "./price.ts";
import { DEFAULTS, parseParams as parseListParams, type ListParams } from "./products-list.ts";

/**
 * Catalogue → Prices (issue 2319): prices of many products on one screen. What is in the URL,
 * what the API is asked, and which rows changed. The shop's rules stay on the server: each row
 * saves through POST /admin/variants/:id/shop-price (#2311) and the call-for-price switch through
 * POST /admin/variants/:id/pricing. The margin flag uses the shared guard (@technova/clients),
 * the same formula as the Price box, only for roles the server sends the cost to.
 *
 * The URL state, the overview request and the paging are the products list's (#382,
 * lib/products-list.ts), without its tabs and stock filter: this screen has no stock yet.
 */
export {
  DEFAULTS,
  PAGE_SIZE,
  isFiltered,
  overviewPath,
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

/** The variants of the page's products, in one request. */
export function variantsPath(productIds: readonly string[]): `/admin/${string}` {
  const out = new URLSearchParams({
    fields: "id,variants.id,variants.title,variants.sku",
    limit: String(productIds.length),
  });
  for (const id of productIds) out.append("id[]", id);
  return `/admin/products?${out.toString()}`;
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

/** What was typed in a row; a field left alone is undefined. */
export type Draft = { price?: string; callForPrice?: boolean };

export type RowError = "required" | "whole" | "too_high" | "card";

/** The typed price as whole taka, or the reason it is not one. "" is no price. */
export function parsePrice(text: string): number | RowError | null {
  const value = parseTaka(text);
  if (value === null) return null;
  // Only digits and commas, and still refused: above the maximum.
  if (value === "invalid") return /^\d[\d,]*$/.test(text.trim()) ? "too_high" : "whole";
  return value > 0 ? value : "whole";
}

/** What a row will send: a call-for-price change and/or a new price. Null when nothing changed. */
export type Change = { callForPrice?: boolean; amount?: number };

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
  // The card price must stay between the price and 1.5 × it (#2307): change it first.
  const card = row.pricing.card_amount;
  if (out.amount !== undefined && card !== null && cardRefused(card, out.amount)) return "card";
  return Object.keys(out).length ? out : null;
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
 * The requests that save one row, in order. Call for price goes first: switched off, it lets the
 * price be set; switched on, it deletes the cash price and nothing else is sent. Every price save
 * also removes "Price Bangladesh", so customers pay the price typed (as the Price box's default).
 */
export function saveRequests(
  variantId: string,
  change: Change,
): { path: `/admin/${string}`; body: Record<string, unknown> }[] {
  const out: { path: `/admin/${string}`; body: Record<string, unknown> }[] = [];
  if (change.callForPrice !== undefined) {
    // A card price needs a cash price, which call for price has not: it goes with it.
    out.push({
      path: pricingPath(variantId),
      body: { card_amount: null, call_for_price: change.callForPrice },
    });
  }
  if (change.amount !== undefined) {
    out.push({
      path: shopPricePath(variantId),
      body: { amount: change.amount, remove_region: true },
    });
  }
  return out;
}

/** Why a row was not saved; each has its own sentence (messages.ts PRICE_TABLE.failed). */
export type Failure = "forbidden" | "unavailable" | "invalid" | "error" | "conflict" | "card";

/**
 * The reason for a failed request. A 400 on the price save of a row whose card price no longer
 * fits it is the card rule; the API's own text is never shown.
 */
export function failureOf(error: unknown, cardRule = false): Failure {
  if (!(error instanceof ApiError)) return "error";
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
      /** Call for price was switched off, the price failed, and it was switched on again. */
      reverted: boolean;
    };

/**
 * Saves one row. It first reads the prices again and writes nothing when they changed since the
 * table showed them (the price routes have no stale-write check of their own; as the product
 * screen, lib/price.ts `pricingChanged`). When the price fails after call for price was switched
 * off, call for price goes back on, so the variant is never left without either.
 */
export async function saveRow(
  row: Row,
  change: Change,
  api: {
    get: (path: `/admin/${string}`) => Promise<Pricing>;
    post: (path: `/admin/${string}`, body: Record<string, unknown>) => Promise<Pricing>;
  },
): Promise<RowOutcome> {
  let now: Pricing;
  try {
    now = await api.get(pricingPath(row.variantId));
  } catch (error) {
    return { ok: false, reason: failureOf(error), pricing: null, reverted: false };
  }
  if (pricingChanged(row.pricing, now)) {
    return { ok: false, reason: "conflict", pricing: now, reverted: false };
  }
  let latest = now;
  let switchedOff = false;
  for (const req of saveRequests(row.variantId, change)) {
    try {
      latest = await api.post(req.path, req.body);
      if (req.body.call_for_price === false) switchedOff = true;
    } catch (error) {
      const isPrice = req.path === shopPricePath(row.variantId);
      const card = now.card_amount;
      const cardRule =
        isPrice && card !== null && change.amount !== undefined && cardRefused(card, change.amount);
      let reverted = false;
      if (switchedOff) {
        try {
          latest = await api.post(pricingPath(row.variantId), {
            card_amount: null,
            call_for_price: true,
          });
          reverted = true;
        } catch {
          // Left as it is: the row shows the prices read last.
        }
      }
      return { ok: false, reason: failureOf(error, cardRule), pricing: latest, reverted };
    }
  }
  return { ok: true, pricing: latest };
}
