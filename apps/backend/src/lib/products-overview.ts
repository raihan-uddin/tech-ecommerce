import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { listChecks, type CheckView, type Twin } from "./product-check-store";
import { findDuplicateGroups, twinsOf } from "./product-checks";
import { needsPhoto } from "./search/documents";
import { loadShopPrices, type ShopPriceRead } from "./shop-price";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import {
  loadVariantStock,
  productStockByLocation,
  stockStates,
  type StockState,
} from "./stock-state";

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
 * - `no_price`: a variant without a price customers pay (see `cashPrice`) that nobody marked as
 *   call for price, or no variant;
 * - `no_category`: in no category, so a shopper finds it only by search or a link;
 * - `stock_not_counted`: a variant with "Managed inventory" off: it never runs out and no stock list
 *   has it;
 * - `in_stock` / `low_stock` / `out_of_stock`: the stock state of lib/stock-state (the same as
 *   the shop; `in_stock` issue 2329).
 *
 * A row also carries its brand and the category paths it is in (issue 2302), for the brand
 * and category filters; its cash price (issue 2312, only for `prices.view`) and its stock by
 * location (issue 2312, only for `stock.view`).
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
  "in_stock",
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
export const STOCK_TABS: readonly OverviewTab[] = ["in_stock", "low_stock", "out_of_stock"];

/** What is easily forgotten on a product made by hand or by an import (issue 2139). */
const GAPS = ["no_price", "no_category", "stock_not_counted"] as const;
export type Gaps = Record<(typeof GAPS)[number], boolean>;
const NO_GAPS: Gaps = { no_price: false, no_category: false, stock_not_counted: false };

/**
 * Where a product sits (issue 2302): its brand (and its name, issue 2339: a list shows it without
 * reading every brand), and each category's path (`root.child.self`).
 */
export type Placement = {
  brand_id: string | null;
  brand_name: string | null;
  category_paths: string[];
};
const NO_PLACEMENT: Placement = { brand_id: null, brand_name: null, category_paths: [] };

export type OverviewProduct = {
  id: string;
  title: string;
  handle: string;
  status: string;
  thumbnail?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  variants?:
    | { id?: string; title?: string | null; sku?: string | null; variant_rank?: number | null }[]
    | null;
};

/**
 * The product's cash price (issue 2312): the lowest price customers pay (`readShopPrice().paid`
 * of lib/shop-price: the region price when set, else the shop price; issue 2329) of its variants
 * that are not call for price, and whether they differ. `call_for_price` when every variant is.
 */
export type CashPrice = { price: number | null; price_varies: boolean; call_for_price: boolean };
/**
 * A variant's prices on the row (issues 2329, 2385), as GET /admin/variants/:id/pricing reads
 * them: what customers pay (`paid`), "Price BDT" (`shop_amount`), "Price Bangladesh"
 * (`region_amount`), the card price and the time of the last card price or call for price change.
 * Never the cost in the cached rows: `withVariantCosts` adds it per page for `cost.view`.
 */
export type VariantPaid = {
  id: string;
  title: string | null;
  sku: string | null;
  paid: number | null;
  call_for_price: boolean;
  shop_amount: number | null;
  region_amount: number | null;
  card_amount: number | null;
  price_updated_at: Date | null;
};
/** A variant's price info row (#301), as the overview reads it. */
export type VariantInfo = { card_amount: number | null; price_updated_at: Date | null };
/** The cost fields a `cost.view` role gets per variant (issue 2385), as on GET …/pricing. */
export type VariantCost = {
  cost_amount: number | null;
  margin_pct: number | null;
  min_margin_pct: number;
};
/** The row fields only roles with `prices.view` receive. */
export const PRICE_FIELDS = ["price", "price_varies", "call_for_price", "variants"] as const;

/**
 * `no_price` (issue 2139), by the same rule as the price shown (issue 2329): no variant, or a
 * variant without a price customers pay that nobody marked as call for price.
 */
export function noPrice(variants: readonly VariantPaid[]): boolean {
  return !variants.length || variants.some((v) => v.paid === null && !v.call_for_price);
}

/**
 * Each variant's prices; `paid` is null for a call for price variant (the shop shows no price),
 * while `shop_amount` and `region_amount` are the stored prices, as on GET …/pricing.
 */
export function variantsPaid(
  variants: OverviewProduct["variants"],
  paid: ReadonlyMap<string, number>,
  callForPrice: ReadonlySet<string>,
  prices: ReadonlyMap<string, ShopPriceRead> = new Map(),
  infos: ReadonlyMap<string, VariantInfo> = new Map(),
): VariantPaid[] {
  return (variants ?? []).flatMap((v) =>
    v.id
      ? [
          {
            id: v.id,
            title: v.title ?? null,
            sku: v.sku ?? null,
            paid: callForPrice.has(v.id) ? null : (paid.get(v.id) ?? null),
            call_for_price: callForPrice.has(v.id),
            shop_amount: prices.get(v.id)?.shop ?? null,
            region_amount: prices.get(v.id)?.region ?? null,
            card_amount: infos.get(v.id)?.card_amount ?? null,
            price_updated_at: infos.get(v.id)?.price_updated_at ?? null,
          },
        ]
      : [],
  );
}

/**
 * The page's rows with each variant's cost, margin and the shop's minimum margin (issue 2385),
 * read per page and never kept in the cached rows. Only for `cost.view`: the route's response
 * filter strips `cost_amount` and `margin_pct` for every other role anyway. The margin is worked
 * out as GET /admin/variants/:id/pricing does, on what customers pay.
 */
export async function withVariantCosts(
  container: MedusaContainer,
  rows: OverviewRow[],
): Promise<OverviewRow[]> {
  const ids = rows.flatMap((r) => (r.variants ?? []).map((v) => v.id));
  if (!ids.length) return rows;
  const [costs, guard] = await Promise.all([
    container
      .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
      .listVariantCosts({ variant_id: ids }, { select: ["variant_id", "cost_amount"], take: null }),
    container
      .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
      .getSetting("pricing") as Promise<{ min_margin_pct?: number } | null>,
  ]);
  const costOf = new Map(costs.map((c) => [c.variant_id, Number(c.cost_amount)]));
  const min_margin_pct = guard?.min_margin_pct ?? 0;
  return rows.map((r) =>
    r.variants
      ? {
          ...r,
          variants: r.variants.map((v): VariantPaid & VariantCost => {
            const cost_amount = costOf.get(v.id) ?? null;
            const margin_pct =
              cost_amount !== null && v.paid
                ? Math.round(((v.paid - cost_amount) / v.paid) * 1000) / 10
                : null;
            return { ...v, cost_amount, margin_pct, min_margin_pct };
          }),
        }
      : r,
  );
}

export function cashPrice(
  variantIds: readonly string[],
  shopPrices: ReadonlyMap<string, number>,
  callForPrice: ReadonlySet<string>,
): CashPrice {
  const amounts = variantIds.flatMap((id) => {
    const amount = callForPrice.has(id) ? undefined : shopPrices.get(id);
    return amount === undefined ? [] : [amount];
  });
  return {
    price: amounts.length ? Math.min(...amounts) : null,
    price_varies: new Set(amounts).size > 1,
    call_for_price: variantIds.length > 0 && variantIds.every((id) => callForPrice.has(id)),
  };
}

/** Units at one stock location; `sells`: the shop sells from it, so it counts in the total. */
export type LocationStock = { location_id: string; name: string; units: number; sells: boolean };
/** A row's stock (only with `stock.view`); the counts are null when stock is not counted. */
export type RowStock = {
  stock_state: StockState;
  low_stock_qty?: number;
  stock_total?: number | null;
  stock_by_location?: LocationStock[] | null;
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
    /** Units that can be sold over the locations the shop sells from; only with `stock.view`. */
    stock_total?: number | null;
    stock_by_location?: LocationStock[] | null;
    /** Per variant (issue 2329); only with `prices.view` and `variants=true`. */
    variants?: VariantPaid[];
  } & Partial<CashPrice>;

const written = (v: unknown) => typeof v === "string" && v.trim() !== "";

export function overviewRow(
  p: OverviewProduct,
  stock?: RowStock,
  extra: {
    check?: CheckView | undefined;
    twins?: Twin[] | undefined;
    gaps?: Gaps | undefined;
    placement?: Placement | undefined;
    price?: CashPrice | undefined;
    variants?: VariantPaid[] | undefined;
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
    ...extra.price,
    ...(extra.variants ? { variants: extra.variants } : {}),
    ...(stock
      ? {
          stock_state: stock.stock_state,
          ...(stock.low_stock_qty !== undefined ? { low_stock_qty: stock.low_stock_qty } : {}),
          ...(stock.stock_total !== undefined ? { stock_total: stock.stock_total } : {}),
          ...(stock.stock_by_location !== undefined
            ? { stock_by_location: stock.stock_by_location }
            : {}),
        }
      : {}),
  };
}

/** The row without its cash price: for a role without `prices.view` (issue 2312). */
export function withoutPrices(row: OverviewRow): OverviewRow {
  const out: Partial<OverviewRow> = { ...row };
  for (const f of PRICE_FIELDS) delete out[f];
  return out as OverviewRow;
}

/** The row without its variants: unless asked for with `variants=true` (issue 2329). */
export function withoutVariants(row: OverviewRow): OverviewRow {
  const out: Partial<OverviewRow> = { ...row };
  delete out.variants;
  return out as OverviewRow;
}

export function inTab(row: OverviewRow, tab: OverviewTab): boolean {
  switch (tab) {
    case "all":
      return true;
    case "published":
    case "draft":
      return row.status === tab;
    case "in_stock":
      return row.stock_state === "in";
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

/**
 * Every word of `q` is in the name, handle, a SKU or the brand's name (any case, any order; issue
 * 2400: "hikvision 4mp" finds "Hikvision Bullet 4MP"; issue 2339: also when the name leaves the
 * brand out). An empty search matches everything.
 */
export function matchesSearch(row: OverviewRow, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const fields = [row.title, row.handle, ...row.skus, row.brand_name ?? ""].map((s) =>
    s.toLowerCase(),
  );
  return words.every((w) => fields.some((s) => s.includes(w)));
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
  /** Only this product (issue 2370). */
  id?: string | undefined;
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
      (!query.id || r.id === query.id) &&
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
 * query. `no_price` is not read here: `loadOverview` sets it from the paid prices, so the flag
 * and the price column follow one rule (issue 2329). The brand and categories are read by
 * `product_id`, which both link tables index.
 */
async function loadGaps(
  container: MedusaContainer,
): Promise<Map<string, { gaps: Omit<Gaps, "no_price">; placement: Placement }>> {
  const { rows } = (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
    `select p.id,
            coalesce(v.stock_not_counted, false) as stock_not_counted,
            not exists (select 1 from product_category_product pc
                          join product_category c on c.id = pc.product_category_id
                         where pc.product_id = p.id and c.deleted_at is null) as no_category,
            b.brand_id,
            b.brand_name,
            array(select coalesce(nullif(c.mpath, ''), c.id) from product_category_product pc
                    join product_category c on c.id = pc.product_category_id
                   where pc.product_id = p.id and c.deleted_at is null) as category_paths
       from product p
       left join (
         select pv.product_id,
                bool_or(not pv.manage_inventory) as stock_not_counted
           from product_variant pv
          where pv.deleted_at is null
          group by pv.product_id
       ) v on v.product_id = p.id
       left join lateral (
         select l.brand_id, br.name as brand_name
           from product_product_brand_brand l
           left join brand br on br.id = l.brand_id and br.deleted_at is null
          where l.product_id = p.id and l.deleted_at is null
          limit 1
       ) b on true
      where p.deleted_at is null`,
  )) as { rows: ({ id: string } & Omit<Gaps, "no_price"> & Placement)[] };
  return new Map(
    rows.map(({ id, brand_id, brand_name, category_paths, ...gaps }) => [
      id,
      { gaps, placement: { brand_id, brand_name, category_paths } },
    ]),
  );
}

/** The variants' price info rows (#301): call for price, card price, last change (issue 2385). */
async function loadPriceInfos(container: MedusaContainer) {
  const { rows } = (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
    `select variant_id, call_for_price, card_amount, price_updated_at
         from variant_price_info where deleted_at is null`,
  )) as {
    rows: {
      variant_id: string;
      call_for_price: boolean;
      card_amount: string | number | null;
      price_updated_at: Date | null;
    }[];
  };
  return {
    callForPrice: new Set(rows.filter((r) => r.call_for_price).map((r) => r.variant_id)),
    infos: new Map<string, VariantInfo>(
      rows.map((r) => [
        r.variant_id,
        {
          card_amount: r.card_amount === null ? null : Number(r.card_amount),
          price_updated_at: r.price_updated_at,
        },
      ]),
    ),
  };
}

/**
 * Stock state, units over the selling locations and units per location of every product, from
 * one read of the variants' levels (lib/stock-state) and the location names.
 */
async function loadRowStock(
  container: MedusaContainer,
  productIds: string[],
): Promise<Record<string, RowStock>> {
  if (!productIds.length) return {};
  const [read, places] = await Promise.all([
    loadVariantStock(container, productIds),
    container
      .resolve(Modules.STOCK_LOCATION)
      .listStockLocations({}, { select: ["id", "name"] }) as Promise<
      { id: string; name: string }[]
    >,
  ]);
  const nameOf = new Map(places.map((l) => [l.id, l.name]));
  const states = stockStates(read, productIds);
  const variantsOf = new Map<string, typeof read.variants>();
  for (const v of read.variants) {
    variantsOf.set(v.product_id, [...(variantsOf.get(v.product_id) ?? []), v]);
  }
  return Object.fromEntries(
    productIds.map((id) => {
      const { stock_state, low_stock_qty } = states[id]!;
      const counted = productStockByLocation(variantsOf.get(id) ?? [], read.locations);
      const byLocation = counted
        ? Object.entries(counted.by_location)
            .flatMap(([location_id, units]) => {
              const name = nameOf.get(location_id);
              // A deleted location's levels are not stock.
              if (name === undefined) return [];
              const sells = !read.locations || read.locations.has(location_id);
              return [{ location_id, name, units, sells }];
            })
            .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }))
        : null;
      const stock: RowStock = {
        stock_state,
        ...(low_stock_qty !== undefined ? { low_stock_qty } : {}),
        stock_total: counted?.total ?? null,
        stock_by_location: byLocation,
      };
      return [id, stock];
    }),
  );
}

const rankOf = (v: { variant_rank?: number | null }) => v.variant_rank ?? 0;

/**
 * Every product as an overview row, by name, with its cash price and its variants' paid prices
 * (the route strips them for roles without `prices.view`; the variants also unless asked for). Stock only when `withStock` (`stock.view`).
 */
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
      "variants.id",
      "variants.title",
      "variants.sku",
      "variants.variant_rank",
    ],
  });
  const products = data as OverviewProduct[];
  const [checks, gaps, shopPrices, { callForPrice, infos }] = await Promise.all([
    listChecks(container),
    loadGaps(container),
    loadShopPrices(container),
    loadPriceInfos(container),
  ]);
  const paidPrices = new Map(
    [...shopPrices].flatMap(([id, p]) => (p.paid === null ? [] : [[id, p.paid] as const])),
  );
  const byId = new Map(products.map((p) => [p.id, p]));
  const twins = new Map<string, Twin[]>(
    [...twinsOf(findDuplicateGroups(products))].map(([id, others]) => [
      id,
      others.map((o) => ({ id: o, title: byId.get(o)!.title, handle: byId.get(o)!.handle })),
    ]),
  );
  const checkOf = new Map(checks.map((c) => [c.product_id, c]));
  const stock = withStock
    ? await loadRowStock(
        container,
        products.map((p) => p.id),
      )
    : {};
  return products
    .map((p) => {
      const variants = variantsPaid(
        // Medusa's variant order; the same ranks by id, so a page reads the same every time.
        [...(p.variants ?? [])].sort(
          (a, b) => rankOf(a) - rankOf(b) || (a.id ?? "").localeCompare(b.id ?? ""),
        ),
        paidPrices,
        callForPrice,
        shopPrices,
        infos,
      );
      return overviewRow(p, stock[p.id], {
        check: checkOf.get(p.id),
        twins: twins.get(p.id),
        gaps: {
          ...NO_GAPS,
          ...gaps.get(p.id)?.gaps,
          no_price: noPrice(variants),
        },
        placement: gaps.get(p.id)?.placement,
        price: cashPrice(
          variants.map((v) => v.id),
          paidPrices,
          callForPrice,
        ),
        variants,
      });
    })
    .sort((a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }));
}

/**
 * A cheap fingerprint of everything an overview row is built from (issue 1076): per table, the
 * live row count and the latest `updated_at` (a soft delete changes the count, any edit the
 * date). Products (title, handle, status, photo, description, metadata), variants (SKUs, stock
 * tracking), prices, their rules (the region price) and call for price, categories, the variant ↔ inventory links, stock levels (stocked and reserved quantities), the
 * open checks, the shop settings (the stock threshold) and the locations the shop sells from. One round trip of a few milliseconds,
 * read by the server process itself, so it is right whichever process (server or worker) made
 * the change: no event has to reach this process. null when it cannot be read: no caching.
 */
// Every table `loadOverview` and `loadVariantStock` (lib/stock-state) read. A new table either of them reads must be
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
  // The region price is a price with a rule (issue 2329).
  "price_rule",
  "variant_price_info",
  "product_category",
  // The brand of a product (issue 2302), and its name (issue 2339).
  "product_product_brand_brand",
  "brand",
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
