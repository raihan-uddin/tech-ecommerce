import { formatNumber, formatPrice } from "@technova/ui";
import { PRODUCTS } from "./messages.ts";

/**
 * The products list (issue 382, A04): what is in the URL, what the overview is asked, and how a
 * row's price and stock read. No rule of the shop is decided here: the overview filters and pages
 * (GET /admin/products-overview), and says whether the role sees prices and stock.
 */

/** A04's tabs, as the overview names them. */
export const TABS = [
  "all",
  "published",
  "draft",
  "low_stock",
  "out_of_stock",
  "missing_seo",
] as const;
export type Tab = (typeof TABS)[number];
const STOCK_TABS: readonly Tab[] = ["low_stock", "out_of_stock"];

/** The Stock filter, and the overview filter each one is. */
export const STOCK_FILTERS = {
  // Also products whose stock is not counted, as the shop shows them (issue 2353).
  in: "in_stock",
  low: "low_stock",
  out: "out_of_stock",
  not_counted: "stock_not_counted",
} as const;
export type StockFilter = keyof typeof STOCK_FILTERS;

/**
 * "Needs work" chips (issue 2367), as the overview names its filters. Several combine: every one
 * must hold (`also=`). In this order in the URL and on screen.
 */
export const NEEDS = [
  "no_price",
  "no_category",
  "needs_photo",
  "missing_content",
  "needs_check",
  "possible_duplicates",
  "noindex",
  "distributor_copy",
] as const;
export type Need = (typeof NEEDS)[number];

export const PAGE_SIZE = 50;

export type ListParams = {
  tab: Tab;
  q: string;
  brand: string;
  category: string;
  /** Sub-categories are included unless switched off. */
  subcats: boolean;
  stock: StockFilter | "";
  needs: Need[];
  page: number;
};

export const DEFAULTS: ListParams = {
  tab: "all",
  q: "",
  brand: "",
  category: "",
  subcats: true,
  stock: "",
  needs: [],
  page: 1,
};

// A Medusa id, as the overview takes it.
const ID = /^[A-Za-z0-9_]{1,64}$/;

/**
 * The list's state from the page's URL. Anything unknown is the default; a stock tab or filter
 * for a role without `stock.view` is dropped, so a shared link opens on All instead of an error.
 */
export function parseParams(search: URLSearchParams, canSeeStock: boolean): ListParams {
  const tab = TABS.find((t) => t === search.get("tab")) ?? "all";
  const stock = search.get("stock") ?? "";
  // `noprice=1` is how links before the chips asked for no price.
  const asked = new Set([
    ...(search.get("needs") ?? "").split(","),
    ...(search.get("noprice") === "1" ? ["no_price"] : []),
  ]);
  const page = Number(search.get("page"));
  const id = (key: string) => {
    const v = search.get(key) ?? "";
    return ID.test(v) ? v : "";
  };
  return {
    tab: STOCK_TABS.includes(tab) && !canSeeStock ? "all" : tab,
    q: (search.get("q") ?? "").trim().slice(0, 100),
    brand: id("brand"),
    category: id("category"),
    subcats: search.get("subcats") !== "no",
    stock: canSeeStock && stock in STOCK_FILTERS ? (stock as StockFilter) : "",
    needs: NEEDS.filter((n) => asked.has(n)),
    page: Number.isInteger(page) && page > 1 && page <= 10_000 ? page : 1,
  };
}

/** The page's query string for this state, without the defaults ("" for the plain list). */
export function toSearch(p: ListParams): string {
  const out = new URLSearchParams();
  if (p.tab !== "all") out.set("tab", p.tab);
  if (p.q) out.set("q", p.q);
  if (p.brand) out.set("brand", p.brand);
  if (p.category) out.set("category", p.category);
  if (p.category && !p.subcats) out.set("subcats", "no");
  if (p.stock) out.set("stock", p.stock);
  if (p.needs.length) out.set("needs", p.needs.join(","));
  if (p.page > 1) out.set("page", String(p.page));
  return out.toString();
}

/** The overview request for this state. */
export function overviewPath(p: ListParams): `/admin/${string}` {
  const out = new URLSearchParams({
    tab: p.tab,
    limit: String(PAGE_SIZE),
    offset: String((p.page - 1) * PAGE_SIZE),
  });
  if (p.q) out.set("q", p.q);
  if (p.brand) out.set("brand", p.brand);
  if (p.category) {
    out.set("category", p.category);
    if (!p.subcats) out.set("subcats", "no");
  }
  const also = [...(p.stock ? [STOCK_FILTERS[p.stock]] : []), ...p.needs];
  if (also.length) out.set("also", also.join(","));
  return `/admin/products-overview?${out.toString()}`;
}

/** Any filter or search narrows the list (the tab is not a filter: its count shows). */
export function isFiltered(p: ListParams): boolean {
  return !!(p.q || p.brand || p.category || p.stock || p.needs.length);
}

/** The chips after one is switched on or off, in NEEDS order. */
export function toggleNeed(needs: readonly Need[], need: Need): Need[] {
  const on = new Set(needs);
  if (on.has(need)) on.delete(need);
  else on.add(need);
  return NEEDS.filter((n) => on.has(n));
}

/**
 * The chips to draw: those the overview counts for this role and search, with their count. A
 * chip it does not count (a filter the role may not use) is left out.
 */
export function needChips(
  counts: Partial<Record<string, number>>,
): { need: Need; count: number }[] {
  return NEEDS.flatMap((need) => {
    const count = counts[need];
    return typeof count === "number" ? [{ need, count }] : [];
  });
}

/** The overview's answer, as far as this list reads it. */
export type OverviewRow = {
  id: string;
  title: string;
  status: string;
  thumbnail: string | null;
  skus: string[];
  brand_id: string | null;
  content_status: "unique" | "distributor_copy" | "missing";
  no_price: boolean;
  // Only with `prices: true`.
  price?: number | null;
  price_varies?: boolean;
  call_for_price?: boolean;
  // Only with `stock: true`.
  stock_state?: "in" | "low" | "out";
  stock_total?: number | null;
  stock_by_location?: { location_id: string; name: string; units: number; sells: boolean }[] | null;
};

export type Overview = {
  products: OverviewRow[];
  count: number;
  counts: Partial<Record<string, number>>;
  stock: boolean;
  prices?: boolean;
};

export type PriceCell = { text: string; tone: "normal" | "muted" | "danger" };

/** The price cell: "৳1,18,500", "From ৳32,900", "Call for price" or "No price". */
export function priceCell(row: OverviewRow): PriceCell {
  if (typeof row.price === "number") {
    const amount = formatPrice(row.price);
    return { text: row.price_varies ? PRODUCTS.price.from(amount) : amount, tone: "normal" };
  }
  if (row.call_for_price) return { text: PRODUCTS.price.call, tone: "muted" };
  return { text: PRODUCTS.price.none, tone: "danger" };
}

/** The stock cell as A04 draws it: "42 · Agargaon 8 · WH 31", or "Not counted". */
export function stockCell(row: OverviewRow): string {
  if (row.stock_total === null || row.stock_total === undefined) return PRODUCTS.stock.notCounted;
  const places = row.stock_by_location ?? [];
  // One place adds nothing to the total; with more, each that holds units is named.
  const parts =
    places.length > 1
      ? places
          .filter((l) => l.units > 0)
          .map((l) =>
            l.sells
              ? `${l.name} ${formatNumber(l.units)}`
              : PRODUCTS.stock.notSold(l.name, formatNumber(l.units)),
          )
      : [];
  return [formatNumber(row.stock_total), ...parts].join(" · ");
}

export type Status = keyof typeof PRODUCTS.status;

/** A04's Status column: draft, then the stock state when the role sees it, else active. */
export function statusOf(row: OverviewRow): Status {
  if (row.status === "draft") return "draft";
  if (row.status !== "published") return "other";
  if (row.stock_state === "out") return "out";
  if (row.stock_state === "low") return "low";
  return "active";
}

export type Category = { id: string; name: string; parent_category_id: string | null };

/** Categories in tree order, each with its depth, for the Category filter. */
export function categoryTree(
  list: readonly Category[],
): { id: string; name: string; depth: number }[] {
  const ids = new Set(list.map((c) => c.id));
  const children = new Map<string | null, Category[]>();
  for (const c of list) {
    // A parent that is not in the list (deleted) makes it a top category.
    const parent =
      c.parent_category_id && ids.has(c.parent_category_id) ? c.parent_category_id : null;
    children.set(parent, [...(children.get(parent) ?? []), c]);
  }
  const out: { id: string; name: string; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    const kids = [...(children.get(parent) ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
    );
    for (const c of kids) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push({ id: c.id, name: c.name, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** j and k on the list: one row down or up, stopping at the ends; the first press lands on row 1. */
export function stepRow(index: number, key: "j" | "k", count: number): number {
  if (count === 0) return -1;
  if (index < 0) return 0;
  return key === "j" ? Math.min(index + 1, count - 1) : Math.max(index - 1, 0);
}

/** The bulk bar's request: `POST /admin/products/batch`, the status of each selected product. */
export function batchBody(ids: readonly string[], status: "published" | "draft") {
  return { update: ids.map((id) => ({ id, status })) };
}

/** "in Security › Cameras": where a category sits, for the Category picker. */
export function categoryParents(list: readonly Category[]): Map<string, string> {
  const byId = new Map(list.map((c) => [c.id, c]));
  const out = new Map<string, string>();
  for (const c of list) {
    const names: string[] = [];
    const seen = new Set([c.id]);
    let parent = c.parent_category_id ? byId.get(c.parent_category_id) : undefined;
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      names.unshift(parent.name);
      parent = parent.parent_category_id ? byId.get(parent.parent_category_id) : undefined;
    }
    if (names.length) out.set(c.id, names.join(" › "));
  }
  return out;
}
