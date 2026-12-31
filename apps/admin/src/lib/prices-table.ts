import { belowMinMargin, lowestAllowedPrice } from "@technova/clients/pricing-guard";

/**
 * Catalogue → Prices (issue 2319): prices of many products on one screen. What is in the URL,
 * what the API is asked, and which rows changed. The shop's rules stay on the server: each row
 * saves through POST /admin/variants/:id/shop-price (#2311) and the call-for-price switch through
 * POST /admin/variants/:id/pricing. The margin flag uses the shared guard (@technova/clients),
 * the same formula as the Price box, only for roles the server sends the cost to.
 *
 * The URL names and the overview request follow the products list (#382, PR 2328), without its
 * tabs and stock filter; to share once both have merged.
 */

/** Products per page (the overview's page); each of their variants is one row. */
export const PAGE_SIZE = 50;
/** At most this many rows go in one Save; the rest stay changed for the next one. */
export const SAVE_MAX = 50;
/** Requests at the same time, while loading rows and while saving. */
export const PARALLEL = 4;
/** The server's typo guard for a shop price (#2311, MAX_SHOP_PRICE): ৳10 crore. */
export const PRICE_MAX = 100_000_000;

export type Params = {
  q: string;
  brand: string;
  category: string;
  /** Sub-categories are included unless switched off. */
  subcats: boolean;
  noPrice: boolean;
  page: number;
};

export const DEFAULTS: Params = {
  q: "",
  brand: "",
  category: "",
  subcats: true,
  noPrice: false,
  page: 1,
};

// A Medusa id, as the overview takes it.
const ID = /^[A-Za-z0-9_]{1,64}$/;

/** The screen's state from its URL; anything unknown is the default. */
export function parseParams(search: URLSearchParams): Params {
  const page = Number(search.get("page"));
  const id = (key: string) => {
    const v = search.get(key) ?? "";
    return ID.test(v) ? v : "";
  };
  return {
    q: (search.get("q") ?? "").trim().slice(0, 100),
    brand: id("brand"),
    category: id("category"),
    subcats: search.get("subcats") !== "no",
    noPrice: search.get("noprice") === "1",
    page: Number.isInteger(page) && page > 1 && page <= 10_000 ? page : 1,
  };
}

/** The query string for this state, without the defaults. */
export function toSearch(p: Params): string {
  const out = new URLSearchParams();
  if (p.q) out.set("q", p.q);
  if (p.brand) out.set("brand", p.brand);
  if (p.category) out.set("category", p.category);
  if (p.category && !p.subcats) out.set("subcats", "no");
  if (p.noPrice) out.set("noprice", "1");
  if (p.page > 1) out.set("page", String(p.page));
  return out.toString();
}

export function isFiltered(p: Params): boolean {
  return !!(p.q || p.brand || p.category || p.noPrice);
}

/** The overview request: it filters and pages; one page is PAGE_SIZE products. */
export function overviewPath(p: Params): `/admin/${string}` {
  const out = new URLSearchParams({
    limit: String(PAGE_SIZE),
    offset: String((p.page - 1) * PAGE_SIZE),
  });
  if (p.q) out.set("q", p.q);
  if (p.brand) out.set("brand", p.brand);
  if (p.category) {
    out.set("category", p.category);
    if (!p.subcats) out.set("subcats", "no");
  }
  if (p.noPrice) out.set("also", "no_price");
  return `/admin/products-overview?${out.toString()}`;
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

/** GET/POST /admin/variants/:id/pricing and POST …/shop-price answer this. */
export type Pricing = {
  variant_id: string;
  /** What customers pay: "Price Bangladesh" when set, else the shop price (#2311). */
  amount: number | null;
  shop_amount?: number | null;
  region_amount?: number | null;
  call_for_price: boolean;
  // Only for roles with `cost.view`.
  cost_amount?: number | null;
  min_margin_pct?: number;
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

export type RowError = "required" | "whole" | "too_high";

/** The typed price as whole taka, or the reason it is not one. "" is no price. */
export function parsePrice(text: string): number | RowError | null {
  const t = text.replace(/[,\s]/g, "");
  if (t === "") return null;
  if (!/^\d+$/.test(t)) return "whole";
  const n = Number(t);
  if (n <= 0) return "whole";
  if (n > PRICE_MAX) return "too_high";
  return n;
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
      path: `/admin/variants/${variantId}/pricing`,
      body: { card_amount: null, call_for_price: change.callForPrice },
    });
  }
  if (change.amount !== undefined) {
    out.push({
      path: `/admin/variants/${variantId}/shop-price`,
      body: { amount: change.amount, remove_region: true },
    });
  }
  return out;
}
