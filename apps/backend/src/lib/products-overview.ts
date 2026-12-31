import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { listChecks, type CheckView, type Twin } from "./product-check-store";
import { findDuplicateGroups, twinsOf } from "./product-checks";
import { needsPhoto } from "./search/documents";
import { CURRENCY } from "./seed-store";
import { getStockState, type StockState } from "./stock-state";

/**
 * Products overview (issue 306): the product list with the filters Medusa's own list lacks.
 * Every flag follows what the shop does with the product, so a tab holds the products a
 * shopper (or Google) would actually see that way:
 * - `missing_seo`: no `seo_title` or no `seo_description` (the page falls back to the name);
 * - `missing_content`: no description;
 * - `unique_content` / `distributor_copy`: the row's `content_status` (issue 303): staff marked
 *   the text as the shop's own (`metadata.content_status`), or nobody did, so it counts as the
 *   distributor's copy. A product without a description is `missing` whatever the mark says;
 * - `needs_photo`: flagged `needs_photo` or no thumbnail (the card shows the placeholder);
 * - `noindex`: flagged `seo_noindex`;
 * - `needs_check`: staff flagged it for a data check and it is still open (module product-check);
 * - `possible_duplicates`: another product has the same model code or title (lib/product-checks);
 * - `no_price`: a variant without a normal price that nobody marked as call for price, or no variant;
 * - `no_category`: in no category, so a shopper finds it only by search or a link;
 * - `stock_not_counted`: a variant with "Managed inventory" off: it never runs out and no stock list
 *   has it;
 * - `low_stock` / `out_of_stock`: the stock state of lib/stock-state (the same as the shop).
 *
 * A row also carries its brand and the category paths it is in (issue 2302), for the brand
 * and category filters.
 *
 * The whole catalogue is read and filtered in memory: there is no index on metadata, and the stock
 * state is not a column. The rows are kept between requests while a cheap fingerprint of the
 * tables they come from is unchanged (`getOverviewRows`, issue 1076), so a request costs one
 * small query plus the filtering.
 */
export const OVERVIEW_TABS = [
  "all",
  "published",
  "draft",
  "low_stock",
  "out_of_stock",
  "stock_not_counted",
  "no_price",
  "no_category",
  "missing_seo",
  "missing_content",
  "unique_content",
  "distributor_copy",
  "needs_photo",
  "noindex",
  "needs_check",
  "possible_duplicates",
] as const;
export type OverviewTab = (typeof OVERVIEW_TABS)[number];
/** Tabs that show stock: only for roles with `stock.view`. */
export const STOCK_TABS: readonly OverviewTab[] = ["low_stock", "out_of_stock"];

/** What is easily forgotten on a product made by hand or by an import (issue 2139). */
const GAPS = ["no_price", "no_category", "stock_not_counted"] as const;
export type Gaps = Record<(typeof GAPS)[number], boolean>;
const NO_GAPS: Gaps = { no_price: false, no_category: false, stock_not_counted: false };

/** Where a product sits (issue 2302): its brand, and each category's path (`root.child.self`). */
export type Placement = { brand_id: string | null; category_paths: string[] };
const NO_PLACEMENT: Placement = { brand_id: null, category_paths: [] };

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

export type OverviewRow = Gaps &
  Placement & {
    id: string;
    title: string;
    handle: string;
    status: string;
    thumbnail: string | null;
    skus: string[];
    missing_seo: boolean;
    missing_content: boolean;
    /** Whose text the product page shows (issue 303); `missing` = no description. */
    content_status: "unique" | "distributor_copy" | "missing";
    needs_photo: boolean;
    noindex: boolean;
    needs_check: boolean;
    possible_duplicates: boolean;
    /** The open check: why and the staff note. */
    check?: { reasons: string[]; note: string | null };
    /** The other products that look the same. */
    twins?: Twin[];
    /** Only with `stock.view`. */
    stock_state?: StockState;
    low_stock_qty?: number;
  };

const written = (v: unknown) => typeof v === "string" && v.trim() !== "";

export function overviewRow(
  p: OverviewProduct,
  stock?: { stock_state: StockState; low_stock_qty?: number },
  extra: {
    check?: CheckView | undefined;
    twins?: Twin[] | undefined;
    gaps?: Gaps | undefined;
    placement?: Placement | undefined;
  } = {},
): OverviewRow {
  const check = extra.check?.status === "open" ? extra.check : undefined;
  const twins = extra.twins?.length ? extra.twins : undefined;
  const meta = p.metadata ?? {};
  return {
    id: p.id,
    title: p.title,
    handle: p.handle,
    status: p.status,
    thumbnail: p.thumbnail || null,
    skus: (p.variants ?? []).flatMap((v) => (v.sku ? [v.sku] : [])),
    ...NO_GAPS,
    ...extra.gaps,
    ...NO_PLACEMENT,
    ...extra.placement,
    missing_seo: !written(meta.seo_title) || !written(meta.seo_description),
    missing_content: !written(p.description),
    content_status: !written(p.description)
      ? "missing"
      : meta.content_status === "unique"
        ? "unique"
        : "distributor_copy",
    needs_photo: needsPhoto(meta) || !p.thumbnail,
    noindex: meta.seo_noindex === true,
    needs_check: !!check,
    possible_duplicates: !!twins,
    ...(check ? { check: { reasons: check.reasons, note: check.note } } : {}),
    ...(twins ? { twins } : {}),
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
    case "unique_content":
      return row.content_status === "unique";
    case "distributor_copy":
      return row.content_status === "distributor_copy";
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

/**
 * In the brand (issue 2302), and in the category: directly, or with `subcats` also in one of
 * its sub-categories at any depth (the category is then anywhere on the path).
 */
export function matchesPlacement(
  row: OverviewRow,
  f: { brand?: string | undefined; category?: string | undefined; subcats: boolean },
): boolean {
  if (f.brand && row.brand_id !== f.brand) return false;
  if (!f.category) return true;
  const category = f.category;
  return row.category_paths.some((path) => {
    const ids = path.split(".");
    return f.subcats ? ids.includes(category) : ids[ids.length - 1] === category;
  });
}

/** Extra filters that narrow the tab: every one must hold (the tab itself is one of them). */
export const ALSO_FILTERS = OVERVIEW_TABS.filter((t) => t !== "all");

export type OverviewQuery = {
  tab: OverviewTab;
  q: string;
  /** Narrow the tab further: a row must be in every one of these as well. */
  also: OverviewTab[];
  /** Only this brand's products (issue 2302). */
  brand?: string | undefined;
  /** Only this category's products; with `subcats` also its sub-categories' (issue 2302). */
  category?: string | undefined;
  subcats?: boolean;
  limit: number;
  offset: number;
  /** Tabs this role may see (stock tabs only with `stock.view`). */
  tabs: readonly OverviewTab[];
};

/**
 * One page of the overview plus the tab counts, from all rows. The search and the extra
 * filters narrow every count, so a tab count is what that tab would show right now. The tabs of
 * forgotten things show published products first: those are in the shop already.
 */
export function queryOverview(rows: OverviewRow[], query: OverviewQuery) {
  const placement = {
    brand: query.brand,
    category: query.category,
    subcats: query.subcats ?? true,
  };
  const narrowed = rows.filter(
    (r) =>
      matchesSearch(r, query.q) &&
      query.also.every((f) => inTab(r, f)) &&
      matchesPlacement(r, placement),
  );
  const matching = narrowed.filter((r) => inTab(r, query.tab));
  if (GAPS.some((gap) => gap === query.tab)) {
    matching.sort((a, b) => Number(b.status === "published") - Number(a.status === "published"));
  }
  return {
    products: matching.slice(query.offset, query.offset + query.limit),
    count: matching.length,
    counts: tabCounts(narrowed, query.tabs),
  };
}

/**
 * The forgotten things per product, and its brand and category paths (issue 2302), in one
 * query. A price list's price is not the normal price. The brand and categories are read by
 * `product_id`, which both link tables index.
 */
async function loadGaps(
  container: MedusaContainer,
): Promise<Map<string, { gaps: Gaps; placement: Placement }>> {
  const { rows } = (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
    `select p.id,
            coalesce(v.no_price, true) as no_price,
            coalesce(v.stock_not_counted, false) as stock_not_counted,
            not exists (select 1 from product_category_product pc
                          join product_category c on c.id = pc.product_category_id
                         where pc.product_id = p.id and c.deleted_at is null) as no_category,
            (select l.brand_id from product_product_brand_brand l
              where l.product_id = p.id and l.deleted_at is null
              limit 1) as brand_id,
            array(select coalesce(nullif(c.mpath, ''), c.id) from product_category_product pc
                    join product_category c on c.id = pc.product_category_id
                   where pc.product_id = p.id and c.deleted_at is null) as category_paths
       from product p
       left join (
         select pv.product_id,
                bool_or(not pv.manage_inventory) as stock_not_counted,
                bool_or(priced.variant_id is null and asked.variant_id is null) as no_price
           from product_variant pv
           left join (
             select distinct link.variant_id from product_variant_price_set link
               join price pr on pr.price_set_id = link.price_set_id
              where link.deleted_at is null and pr.deleted_at is null
                and pr.price_list_id is null and pr.currency_code = '${CURRENCY}'
           ) priced on priced.variant_id = pv.id
           left join (
             select distinct variant_id from variant_price_info
              where call_for_price and deleted_at is null
           ) asked on asked.variant_id = pv.id
          where pv.deleted_at is null
          group by pv.product_id
       ) v on v.product_id = p.id
      where p.deleted_at is null`,
  )) as { rows: ({ id: string } & Gaps & Placement)[] };
  return new Map(
    rows.map(({ id, brand_id, category_paths, ...gaps }) => [
      id,
      { gaps, placement: { brand_id, category_paths } },
    ]),
  );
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
  const [checks, gaps] = await Promise.all([listChecks(container), loadGaps(container)]);
  const byId = new Map(products.map((p) => [p.id, p]));
  const twins = new Map<string, Twin[]>(
    [...twinsOf(findDuplicateGroups(products))].map(([id, others]) => [
      id,
      others.map((o) => ({ id: o, title: byId.get(o)!.title, handle: byId.get(o)!.handle })),
    ]),
  );
  const checkOf = new Map(checks.map((c) => [c.product_id, c]));
  const stock = withStock
    ? await getStockState(
        container,
        products.map((p) => p.id),
      )
    : {};
  return products
    .map((p) =>
      overviewRow(p, stock[p.id], {
        check: checkOf.get(p.id),
        twins: twins.get(p.id),
        gaps: gaps.get(p.id)?.gaps,
        placement: gaps.get(p.id)?.placement,
      }),
    )
    .sort((a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }));
}

/**
 * A cheap fingerprint of everything an overview row is built from (issue 1076): per table, the
 * live row count and the latest `updated_at` (a soft delete changes the count, any edit the
 * date). Products (title, handle, status, photo, description, metadata), variants (SKUs, stock
 * tracking), prices and call for price, categories, the variant ↔ inventory links, stock levels (stocked and reserved quantities), the
 * open checks, the shop settings (the stock threshold) and the locations the shop sells from. One round trip of a few milliseconds,
 * read by the server process itself, so it is right whichever process (server or worker) made
 * the change: no event has to reach this process. null when it cannot be read: no caching.
 */
// Every table `loadOverview` and `getStockState` read. A new table either of them reads must be
// added here, or a change to it would not refresh the cached rows (review of #1321).
const STAMP_TABLES = [
  "product",
  "product_variant",
  "product_variant_inventory_item",
  "inventory_level",
  "product_check",
  "shop_setting",
  // Prices and categories (issue 2139).
  "product_variant_price_set",
  "price",
  "variant_price_info",
  "product_category",
  // The brand of a product (issue 2302).
  "product_product_brand_brand",
  // The locations the shop sells from (issue 1761).
  "store",
  "stock_location",
  "sales_channel_stock_location",
  // The shop's sales channel is its publishable key's (issue 1775).
  "api_key",
  "publishable_api_key_sales_channel",
] as const;

export async function overviewStamp(container: MedusaContainer): Promise<string | null> {
  try {
    const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
    const parts = STAMP_TABLES.map(
      (t) =>
        // The sum of all dates also catches an edit that does not raise the latest one (an
        // import with a future date, clock skew, a raw SQL write). The scan is the count's anyway.
        `(select count(*) filter (where deleted_at is null) || ':' || coalesce(max(updated_at)::text, '') || ':' || coalesce(sum(extract(epoch from updated_at))::text, '') from ${t})`,
    );
    // The products of a category: a table without dates.
    parts.push(
      `(select count(*) || ':' || coalesce(sum(hashtext(product_id || product_category_id)), 0) from product_category_product)`,
    );
    const { rows } = (await pg.raw(`select concat_ws('|', ${parts.join(", ")}) as stamp`)) as {
      rows: { stamp: string }[];
    };
    return rows[0]?.stamp ?? null;
  } catch {
    return null;
  }
}

type Snapshot = { stamp: string; rows: OverviewRow[]; at: number };

/** Safety net: rows are read again after this long, even with an unchanged fingerprint. */
export const OVERVIEW_MAX_AGE_MS = 10 * 60_000;

/**
 * The last overview rows per kind (with or without stock), in this process. On globalThis so a
 * reload of this module (dev) keeps one cache.
 */
const cache = ((globalThis as { __tnOverview?: OverviewCache }).__tnOverview ??= {
  snapshots: new Map(),
  loading: new Map(),
});
type OverviewCache = {
  snapshots: Map<boolean, Snapshot>;
  /** By kind and fingerprint: a request never waits for a read of an older catalogue. */
  loading: Map<string, Promise<OverviewRow[]>>;
};

/** Drops the cached rows (tests; a change the fingerprint cannot see). */
export function forgetOverview(): void {
  cache.snapshots.clear();
  cache.loading.clear();
}

/**
 * The overview rows, reusing the last ones while nothing they are built from has changed
 * (`overviewStamp`). A changed catalogue is read again, once for concurrent requests. Without a
 * fingerprint every request reads the catalogue, as before.
 */
export async function getOverviewRows(
  container: MedusaContainer,
  withStock: boolean,
  load: (c: MedusaContainer, s: boolean) => Promise<OverviewRow[]> = loadOverview,
): Promise<{ rows: OverviewRow[]; cached: boolean }> {
  const stamp = await overviewStamp(container);
  if (stamp === null) return { rows: await load(container, withStock), cached: false };
  const hit = cache.snapshots.get(withStock);
  if (hit?.stamp === stamp && Date.now() - hit.at < OVERVIEW_MAX_AGE_MS) {
    return { rows: hit.rows, cached: true };
  }
  const key = `${withStock}|${stamp}`;
  let pending = cache.loading.get(key);
  if (!pending) {
    pending = load(container, withStock)
      .then((rows) => {
        cache.snapshots.set(withStock, { stamp, rows, at: Date.now() });
        return rows;
      })
      .finally(() => cache.loading.delete(key));
    cache.loading.set(key, pending);
  }
  return { rows: await pending, cached: false };
}
