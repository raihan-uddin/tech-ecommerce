import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { needsPhoto } from "./search/documents";
import { getStockState, type StockState } from "./stock-state";

/**
 * Products overview (issue 306): the product list with the filters Medusa's own list lacks.
 * Every flag follows what the shop does with the product, so a tab holds the products a
 * shopper (or Google) would actually see that way:
 * - `missing_seo`: no `seo_title` or no `seo_description` (the page falls back to the name);
 * - `missing_content`: no description;
 * - `needs_photo`: flagged `needs_photo` or no thumbnail (the card shows the placeholder);
 * - `noindex`: flagged `seo_noindex`;
 * - `low_stock` / `out_of_stock`: the stock state of lib/stock-state (the same as the shop).
 *
 * The whole catalogue is read and filtered in memory on each request: there is no index on
 * metadata, and the stock state is not a column. Fine for a catalogue of a few thousand products.
 */
export const OVERVIEW_TABS = [
  "all",
  "published",
  "draft",
  "low_stock",
  "out_of_stock",
  "missing_seo",
  "missing_content",
  "needs_photo",
  "noindex",
] as const;
export type OverviewTab = (typeof OVERVIEW_TABS)[number];
/** Tabs that show stock: only for roles with `stock.view`. */
export const STOCK_TABS: readonly OverviewTab[] = ["low_stock", "out_of_stock"];

export type OverviewProduct = {
  id: string;
  title: string;
  handle: string;
  status: string;
  thumbnail?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  variants?: { sku?: string | null }[] | null;
};

export type OverviewRow = {
  id: string;
  title: string;
  handle: string;
  status: string;
  thumbnail: string | null;
  skus: string[];
  missing_seo: boolean;
  missing_content: boolean;
  needs_photo: boolean;
  noindex: boolean;
  /** Only with `stock.view`. */
  stock_state?: StockState;
  low_stock_qty?: number;
};

const written = (v: unknown) => typeof v === "string" && v.trim() !== "";

export function overviewRow(
  p: OverviewProduct,
  stock?: { stock_state: StockState; low_stock_qty?: number },
): OverviewRow {
  const meta = p.metadata ?? {};
  return {
    id: p.id,
    title: p.title,
    handle: p.handle,
    status: p.status,
    thumbnail: p.thumbnail || null,
    skus: (p.variants ?? []).flatMap((v) => (v.sku ? [v.sku] : [])),
    missing_seo: !written(meta.seo_title) || !written(meta.seo_description),
    missing_content: !written(p.description),
    needs_photo: needsPhoto(meta) || !p.thumbnail,
    noindex: meta.seo_noindex === true,
    ...(stock
      ? {
          stock_state: stock.stock_state,
          ...(stock.low_stock_qty !== undefined ? { low_stock_qty: stock.low_stock_qty } : {}),
        }
      : {}),
  };
}

export function inTab(row: OverviewRow, tab: OverviewTab): boolean {
  switch (tab) {
    case "all":
      return true;
    case "published":
    case "draft":
      return row.status === tab;
    case "low_stock":
      return row.stock_state === "low";
    case "out_of_stock":
      return row.stock_state === "out";
    default:
      return row[tab];
  }
}

/** Name, handle or SKU contains `q` (any case). An empty search matches everything. */
export function matchesSearch(row: OverviewRow, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [row.title, row.handle, ...row.skus].some((s) => s.toLowerCase().includes(needle));
}

export function tabCounts(rows: OverviewRow[], tabs: readonly OverviewTab[]) {
  return Object.fromEntries(tabs.map((tab) => [tab, rows.filter((r) => inTab(r, tab)).length]));
}

/** Extra filters that narrow the tab: every one must hold (the tab itself is one of them). */
export const ALSO_FILTERS = OVERVIEW_TABS.filter((t) => t !== "all");

export type OverviewQuery = {
  tab: OverviewTab;
  q: string;
  /** Narrow the tab further: a row must be in every one of these as well. */
  also: OverviewTab[];
  limit: number;
  offset: number;
  /** Tabs this role may see (stock tabs only with `stock.view`). */
  tabs: readonly OverviewTab[];
};

/**
 * One page of the overview plus the tab counts, from all rows. The search and the extra
 * filters narrow every count, so a tab count is what that tab would show right now.
 */
export function queryOverview(rows: OverviewRow[], query: OverviewQuery) {
  const narrowed = rows.filter(
    (r) => matchesSearch(r, query.q) && query.also.every((f) => inTab(r, f)),
  );
  const matching = narrowed.filter((r) => inTab(r, query.tab));
  return {
    products: matching.slice(query.offset, query.offset + query.limit),
    count: matching.length,
    counts: tabCounts(narrowed, query.tabs),
  };
}

/** Every product as an overview row, by name. Stock only when `withStock` (`stock.view`). */
export async function loadOverview(
  container: MedusaContainer,
  withStock: boolean,
): Promise<OverviewRow[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: [
      "id",
      "title",
      "handle",
      "status",
      "thumbnail",
      "description",
      "metadata",
      "variants.sku",
    ],
  });
  const products = data as OverviewProduct[];
  const stock = withStock
    ? await getStockState(
        container,
        products.map((p) => p.id),
      )
    : {};
  return products
    .map((p) => overviewRow(p, stock[p.id]))
    .sort((a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }));
}
