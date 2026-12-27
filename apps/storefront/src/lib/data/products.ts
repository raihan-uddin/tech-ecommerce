import "server-only";
import type { HttpTypes } from "@medusajs/types";
import { unstable_cache } from "next/cache";
import {
  SAFE_HANDLE,
  type ProductDetailRecord,
  type SuccessorRef,
} from "../catalog/product-detail.ts";
import { buyableHandles } from "../catalog/hero.ts";
import { isRedirectedToSuccessor, toCardProduct, type ProductRecord } from "../catalog/products.ts";
import { slimFeedProduct } from "../feeds.ts";
import { slimSitemapProduct, type SitemapProduct } from "../sitemap.ts";
import { getRegion } from "./regions.ts";
import { MedusaUnavailableError, SAFETY_REVALIDATE_SECONDS, storeGet } from "./store.ts";
import { tags } from "./tags.ts";

// Variants with their region price; product text stays English at launch (HANDOFF §2).
// stock_state / low_stock_qty are added to every product by the backend (#182); exact stock
// counts are never requested (product-owner decision 3 Dec).
// metadata: needs_photo, seo_noindex, key_specs, featured (ADR 0008).
// variants.price_info.call_for_price: read-only link field from pricing_extras (issue 301).
export const PRODUCT_FIELDS =
  "id,handle,title,thumbnail,created_at,metadata,*variants.calculated_price,+variants.price_info.call_for_price";

export interface ListProductsInput {
  limit?: number;
  offset?: number;
  /** Products in any of these categories (a parent category passes its children too). */
  categoryIds?: readonly string[];
  /** Medusa order, e.g. "-created_at" (newest first). */
  order?: string;
  /** Also read `brand.handle` (the listing fallback filters a brand in the app). */
  withBrand?: boolean;
  /** Also read attribute values (an attribute landing page filters one of them in the app). */
  withAttributes?: boolean;
  /**
   * Read past the data cache: for pages over its 2 MB limit, whose caller caches a slim result
   * instead (issue 1306).
   */
  noStore?: boolean;
}

export async function listProducts({
  limit = 12,
  offset = 0,
  categoryIds,
  order,
  withBrand,
  withAttributes,
  noStore,
}: ListProductsInput = {}) {
  const region = await getRegion();
  const fields = [
    PRODUCT_FIELDS,
    withBrand ? "+brand.handle" : "",
    withAttributes ? "+attribute_values.*,+attribute_values.attribute.*" : "",
  ]
    .filter(Boolean)
    .join(",");
  const res = await storeGet<HttpTypes.StoreProductListResponse>("/store/products", {
    query: {
      fields,
      region_id: region.id,
      limit,
      offset,
      ...(categoryIds?.length ? { category_id: [...categoryIds] } : {}),
      ...(order ? { order } : {}),
    },
    ...(noStore ? { noStore } : { tags: [tags.listing] }),
  });
  const raw = res?.products ?? [];
  const products = raw.filter((p) => !isRedirectedToSuccessor(p));
  const dropped = raw.length - products.length;
  // `count` is lowered by the products dropped from this page, for display. `total` is the Store
  // API's own count, the one a paging loop compares its offset with (issue 1316): the lowered
  // count would end the loop a page early.
  const total = res?.count ?? 0;
  return { products, count: Math.max(0, total - dropped), total };
}

/**
 * The products staff switched on for the home page's "Featured" row (issue 1118), newest first,
 * whatever their age: the backend names them (the Store API cannot filter on metadata), then
 * their cards are read like any listing. Empty when none is switched on.
 */
export async function listFeaturedProducts(limit: number) {
  const flagged = await storeGet<{ products: { id: string }[] }>("/store/featured-products", {
    query: { limit },
    tags: [tags.listing],
  });
  const ids = (flagged?.products ?? []).map((p) => p.id);
  if (!ids.length) return [];
  const region = await getRegion();
  const res = await storeGet<HttpTypes.StoreProductListResponse>("/store/products", {
    query: {
      fields: PRODUCT_FIELDS,
      region_id: region.id,
      id: ids,
      limit: ids.length,
      order: "-created_at",
    },
    tags: [tags.listing],
  });
  return (res?.products ?? []).filter((p) => !isRedirectedToSuccessor(p));
}

/**
 * Free-text match (Medusa core `q`) for the search page until Meilisearch (lib/search.ts).
 * Never cached: every query string would otherwise add a data-cache entry. Each match carries
 * its categories, for the search page's category tabs (`*categories`: issue 735).
 */
export async function searchProductsByText(
  q: string,
  limit: number,
  categoryIds?: readonly string[],
) {
  const region = await getRegion();
  const res = await storeGet<HttpTypes.StoreProductListResponse>("/store/products", {
    query: {
      fields: `${PRODUCT_FIELDS},*categories`,
      region_id: region.id,
      limit,
      q,
      ...(categoryIds?.length ? { category_id: [...categoryIds] } : {}),
    },
    noStore: true,
  });
  return (res?.products ?? []).filter((p) => !isRedirectedToSuccessor(p));
}

/**
 * The product's variant when it has exactly one, for Add to Cart on cards that come from the
 * search index (which has no variant ids). A product with several variants gives null: the
 * shopper has to choose on the product page, and a variant is never guessed. Never cached.
 */
export async function getOnlyVariantId(productId: string): Promise<string | null> {
  const res = await storeGet<{ products: { variants?: { id: string }[] | null }[] }>(
    "/store/products",
    { query: { id: [productId], fields: "id,variants.id", limit: 1 }, noStore: true },
  );
  const variants = res?.products[0]?.variants ?? [];
  return variants.length === 1 ? variants[0]!.id : null;
}

// Product page: card fields plus text, photos, categories, brand, typed specs, SKU and card price.
// Categories must be `*categories`: Medusa 2.23.1 silently drops `categories.id` (#735).
const DETAIL_FIELDS = [
  PRODUCT_FIELDS,
  "description,*images,*categories",
  "+brand.name,+brand.handle",
  "+attribute_values.*,+attribute_values.attribute.*",
  "+variants.sku,+variants.price_info.card_amount",
  // Variant choice (issue 849): the options, each variant's values and its own photos.
  "*options,*options.values,*variants.options,*variants.images",
].join(",");

export type StockInfo = Pick<ProductRecord, "stock_state" | "low_stock_qty">;

/**
 * Products for card grids by id, preserving caller order (e.g. recently viewed on the empty cart,
 * #909). Never cached because the id list is per-shopper.
 */
export async function getProductsByIds(ids: readonly string[]): Promise<ProductRecord[]> {
  if (!ids.length) return [];
  const region = await getRegion();
  const res = await storeGet<{ products: ProductRecord[] }>("/store/products", {
    query: { id: [...ids], fields: PRODUCT_FIELDS, region_id: region.id, limit: ids.length },
    noStore: true,
  });
  const byId = new Map(
    (res?.products ?? []).filter((p) => !isRedirectedToSuccessor(p)).map((p) => [p.id, p]),
  );
  return ids.map((id) => byId.get(id)).filter((p): p is ProductRecord => !!p);
}

/**
 * The products behind saved variants, for a guest's browser wishlist (issue 1555): one entry per
 * product, in the order of `variantIds` (the newest saved variant of a product is the one kept).
 * A variant that is gone, or whose product left the shop, is not returned. Never cached.
 */
export async function getProductsByVariantIds(
  variantIds: readonly string[],
): Promise<{ product: ProductRecord; variantId: string }[]> {
  if (!variantIds.length) return [];
  const region = await getRegion();
  const res = await storeGet<{ products: ProductRecord[] }>("/store/products", {
    query: {
      variants: { id: [...variantIds] },
      fields: PRODUCT_FIELDS,
      region_id: region.id,
      limit: variantIds.length,
    },
    noStore: true,
  });
  const owner = new Map<string, ProductRecord>();
  for (const p of res?.products ?? []) {
    if (isRedirectedToSuccessor(p)) continue;
    for (const v of p.variants ?? []) if (v.id) owner.set(v.id, p);
  }
  const seen = new Set<string>();
  const out: { product: ProductRecord; variantId: string }[] = [];
  for (const variantId of variantIds) {
    const product = owner.get(variantId);
    if (!product || seen.has(product.id)) continue;
    seen.add(product.id);
    out.push({ product, variantId });
  }
  return out;
}

/**
 * Published products by handle with card fields (price, stock, variant), in the order asked: the
 * product page's Frequently Bought Together (issue 907). An unknown handle is not returned.
 */
export async function getCardProductsByHandles(
  handles: readonly string[],
): Promise<ProductRecord[]> {
  if (!handles.length) return [];
  const region = await getRegion();
  const res = await storeGet<{ products: ProductRecord[] }>("/store/products", {
    query: {
      handle: [...handles],
      fields: PRODUCT_FIELDS,
      region_id: region.id,
      limit: handles.length,
    },
    tags: [tags.listing],
  });
  const found = (res?.products ?? []).filter((p) => !isRedirectedToSuccessor(p));
  return handles.flatMap((h) => found.filter((p) => p.handle === h));
}

/**
 * The published products among `handles` (handle and title only), in the order asked, for the
 * product page's "Compare with" links: an unknown, unpublished, or redirected handle is left out.
 */
export async function getProductsByHandles(
  handles: readonly string[],
): Promise<Pick<ProductRecord, "id" | "handle" | "title">[]> {
  if (!handles.length) return [];
  const res = await storeGet<{
    products: Pick<ProductRecord, "id" | "handle" | "title" | "metadata">[];
  }>("/store/products", {
    query: { handle: [...handles], fields: "id,handle,title,metadata", limit: handles.length },
    tags: [tags.listing],
  });
  const found = (res?.products ?? []).filter((p) => !isRedirectedToSuccessor(p));
  return handles.flatMap((h) => found.filter((p) => p.handle === h));
}

/**
 * Which of `handles` are products a shopper can buy now (`buyableHandles`): the Store API returns
 * only the published ones. For the home hero's slides linked to a product (issue 330). Tagged
 * `listing`, which every stock, price and publish change drops at once.
 */
export async function getBuyableHandles(handles: readonly string[]): Promise<Set<string>> {
  if (!handles.length) return new Set();
  const res = await storeGet<{
    products: Pick<ProductRecord, "handle" | "metadata" | "stock_state">[];
  }>("/store/products", {
    query: { handle: [...handles], fields: "id,handle,metadata", limit: handles.length },
    tags: [tags.listing],
  });
  return buyableHandles(res?.products ?? []);
}

/**
 * The published successor product for a discontinued model (issue 179), or null when the id is
 * missing or unpublished (the Store API only returns published products).
 */
export async function getSuccessorProduct(id: string | null): Promise<SuccessorRef | null> {
  if (!id) return null;
  const res = await storeGet<{
    products: Pick<ProductRecord, "id" | "handle" | "title" | "metadata">[];
  }>("/store/products", {
    query: { id: [id], fields: "id,handle,title,metadata", limit: 1 },
    tags: [tags.listing],
  });
  const found = res?.products[0];
  if (!found?.handle) return null;
  return {
    id: found.id,
    handle: found.handle,
    title: found.title,
    redirectToSuccessor: isRedirectedToSuccessor(found),
  };
}

/**
 * For the cards of discontinued products (S-01 235:9416, issue 179): each product's published
 * successor as a locale-free path ("/{handle}"), by product id. Two cached reads for the whole
 * grid: the products' `successor_id`, then the successors (the Store API returns only published
 * ones, and a successor that is itself redirected away is not offered). A product without a
 * published successor is missing from the map.
 */
export async function getSuccessorPaths(
  productIds: readonly string[],
): Promise<Map<string, string>> {
  const links = new Map<string, string>();
  if (!productIds.length) return links;
  const res = await storeGet<{ products: Pick<ProductRecord, "id" | "metadata">[] }>(
    "/store/products",
    {
      query: { id: [...productIds], fields: "id,metadata", limit: productIds.length },
      tags: [tags.listing],
    },
  );
  const successorOf = new Map<string, string>();
  for (const p of res?.products ?? []) {
    const id = p.metadata?.successor_id;
    if (typeof id === "string" && id.trim()) successorOf.set(p.id, id.trim());
  }
  const ids = [...new Set(successorOf.values())];
  if (!ids.length) return links;
  const found = await storeGet<{
    products: Pick<ProductRecord, "id" | "handle" | "metadata">[];
  }>("/store/products", {
    query: { id: ids, fields: "id,handle,metadata", limit: ids.length },
    tags: [tags.listing],
  });
  const handleOf = new Map(
    (found?.products ?? [])
      .filter((s) => s.handle && SAFE_HANDLE.test(s.handle) && !isRedirectedToSuccessor(s))
      .map((s) => [s.id, s.handle]),
  );
  for (const [product, successor] of successorOf) {
    const handle = handleOf.get(successor);
    if (handle) links.set(product, `/${handle}`);
  }
  return links;
}

export interface ProductCategoryRef {
  id: string;
  parent_category_id?: string | null;
}

/**
 * The current stock state of the given products, by product id, for the cart page: never cached
 * (the cart must not show stock older than the checkout's answer). Also each product's
 * categories, for the cross-sell row (issue 912). `*categories` is required: Medusa drops
 * `categories.id` (issue 735).
 */
export async function getStockStates(
  ids: readonly string[],
): Promise<Map<string, StockInfo & { categories?: ProductCategoryRef[] | null }>> {
  if (!ids.length) return new Map();
  const res = await storeGet<{
    products: ({ id: string; categories?: ProductCategoryRef[] | null } & StockInfo)[];
  }>("/store/products", {
    query: { id: [...ids], fields: "id,*categories", limit: ids.length },
    noStore: true,
  });
  return new Map((res?.products ?? []).map((p) => [p.id, p]));
}

/**
 * Card fields plus categories for one category, for the cart cross-sell row. Cached like
 * `listProducts`, one entry per category. The caller drops products whose own categories are
 * outside the cart's set, because a parent id also returns its children.
 */
export async function listCategoryProducts(
  categoryId: string,
  limit: number,
): Promise<(ProductRecord & { categories?: { id: string }[] | null })[]> {
  const region = await getRegion();
  const res = await storeGet<{
    products: (ProductRecord & { categories?: { id: string }[] | null })[];
  }>("/store/products", {
    query: {
      fields: `${PRODUCT_FIELDS},*categories`,
      region_id: region.id,
      limit,
      category_id: [categoryId],
    },
    tags: [tags.listing],
  });
  return (res?.products ?? []).filter((p) => !isRedirectedToSuccessor(p));
}

const SITEMAP_PAGE = 200;
/** Pages of the catalogue walk read at once: each raw page is a few MB (metadata). */
const SITEMAP_PARALLEL = 4;

/**
 * The product index read. Medusa 2.23.1 cannot narrow it: `categories.id`, `+categories.id` and
 * `metadata.<key>` are silently dropped (#735), so it takes whole categories and metadata and the
 * result is slimmed here (`slimSitemapProduct`).
 */
export const SITEMAP_FIELDS = "handle,updated_at,thumbnail,metadata,*categories,+brand.handle";

/**
 * One page of the whole catalogue, for the sitemaps, the menus and the feeds. A missing page, or an
 * empty one before the end, is a backend hiccup, never "no products": part of the catalogue would
 * empty menus and tell search engines and shopping feeds that products are gone. Asked twice
 * before it fails: a product deleted during the walk moves the end.
 */
async function cataloguePage<T>(offset: number, query: Record<string, unknown>) {
  const read = () =>
    storeGet<{ products: T[]; count: number }>("/store/products", {
      query: { ...query, limit: SITEMAP_PAGE, offset },
      noStore: true,
      slow: true,
    });
  const whole = (res: Awaited<ReturnType<typeof read>>) =>
    res && (res.products.length || offset >= res.count) ? res : null;
  const page = whole(await read()) ?? whole(await read());
  if (!page) throw new MedusaUnavailableError(`Medusa /store/products: no page at ${offset}`);
  return page;
}

/**
 * Every published product's handle, last change, photo and noindex metadata, categories and
 * brand (which categories and brands have products), for the sitemaps, mega menu, home and brand
 * pages: pages of 200, no prices. Categories must be `*categories` (#735). A product redirected
 * to its successor is listed nowhere, so it is left out here too: the menu and brand counts match
 * the listings (issue 179).
 *
 * The raw pages are too big for Next's data cache (over 2 MB each, issue 1098), so they are read
 * uncached and only the slimmed list is cached, under the catalog tag (served stale while it refreshes).
 */
export async function walkProductsForSitemap(): Promise<SitemapProduct[]> {
  const page = (offset: number) =>
    cataloguePage<SitemapProduct>(offset, {
      fields: "handle,updated_at,thumbnail,metadata,*categories,+brand.handle",
    });
  // The first page gives the count; the rest are read SITEMAP_PARALLEL at a time (issue 1455:
  // one after another, 1,000 products took 6 round trips).
  const first = await page(0);
  const pages = [first.products];
  const offsets: number[] = [];
  for (let o = SITEMAP_PAGE; o < first.count; o += SITEMAP_PAGE) offsets.push(o);
  for (let i = 0; i < offsets.length; i += SITEMAP_PARALLEL) {
    const batch = await Promise.all(offsets.slice(i, i + SITEMAP_PARALLEL).map(page));
    pages.push(...batch.map((res) => res.products));
  }
  return pages
    .flat()
    .filter((p) => !isRedirectedToSuccessor(p))
    .map(slimSitemapProduct);
}

/** The walk above, cached under the catalog tag. Pages read lib/data/catalog-memory.ts first. */
export const listProductsForSitemap = unstable_cache(walkProductsForSitemap, ["sitemap-products"], {
  tags: [tags.catalog],
  revalidate: SAFETY_REVALIDATE_SECONDS,
});

/**
 * The category ids of every published product that shows a price (`toCardProduct`: priced and
 * not call for price), for the price-list sitemap: a category has a price list only when one of
 * its products does. Pages of 200 read uncached (over 2 MB each, like the list above); only the
 * ids are cached.
 */
export const listPricedCategoryIds = unstable_cache(
  async (): Promise<string[]> => {
    const region = await getRegion();
    const out: string[] = [];
    for (let offset = 0, seen = 0; ; offset += SITEMAP_PAGE) {
      const { products, count } = await cataloguePage<
        ProductRecord & { categories?: { id: string }[] | null }
      >(offset, { fields: `${PRODUCT_FIELDS},*categories`, region_id: region.id });
      seen += products.length;
      for (const p of products) {
        // A redirected product is in no price list (issue 179).
        if (toCardProduct(p).price !== null && !isRedirectedToSuccessor(p)) {
          out.push(...(p.categories ?? []).map((c) => c.id));
        }
      }
      if (!products.length || seen >= count) return out;
    }
  },
  ["priced-category-ids"],
  { tags: [tags.catalog], revalidate: SAFETY_REVALIDATE_SECONDS },
);

// Product feeds (issue 504): the product page's fields minus typed specs and option labels.
const FEED_FIELDS = [
  PRODUCT_FIELDS,
  "description,*images,*categories",
  "+brand.name,+brand.handle",
].join(",");

/**
 * One page of the feed read, slimmed (`slimFeedProduct`). Raw pages are over Next's 2 MB data-cache
 * limit (whole category records), so they are read uncached and only the slim page is cached, one
 * entry per page, under `listing`: a price or stock change refreshes the feeds at once.
 */
const feedPage = unstable_cache(
  async (regionId: string, offset: number) => {
    const { products, count } = await cataloguePage<ProductDetailRecord>(offset, {
      fields: FEED_FIELDS,
      region_id: regionId,
    });
    return { products: products.map(slimFeedProduct), count };
  },
  ["feed-products"],
  { tags: [tags.listing], revalidate: SAFETY_REVALIDATE_SECONDS },
);

/**
 * Every published product with the fields a product feed needs (lib/feeds.ts), in the BDT region:
 * pages of 200, cached like listings so a price or stock change refreshes the feeds too. A failed
 * read throws (never cached), so the feed route answers 503 instead of an empty feed.
 */
export async function listProductsForFeed(): Promise<ProductDetailRecord[]> {
  const region = await getRegion();
  const out: ProductDetailRecord[] = [];
  for (let offset = 0, seen = 0; ; offset += SITEMAP_PAGE) {
    const { products, count } = await feedPage(region.id, offset);
    seen += products.length;
    out.push(...products);
    if (!products.length || seen >= count) return out;
  }
}

/**
 * Published products by id with the product page fields (specs, brand, stock), in the order
 * asked: the compare page (issue 193). Unknown ids are left out.
 */
export async function getDetailProductsByIds(
  ids: readonly string[],
): Promise<ProductDetailRecord[]> {
  if (!ids.length) return [];
  const region = await getRegion();
  const res = await storeGet<{ products: ProductDetailRecord[] }>("/store/products", {
    query: { id: [...ids], fields: DETAIL_FIELDS, region_id: region.id, limit: ids.length },
    noStore: true,
  });
  const byId = new Map(
    (res?.products ?? []).filter((p) => !isRedirectedToSuccessor(p)).map((p) => [p.id, p]),
  );
  return ids.map((id) => byId.get(id)).filter((p): p is ProductDetailRecord => !!p);
}

const PRODUCT_TIMEOUT_MS = 5000;

export interface CompareSummary {
  id: string;
  title: string;
  categoryIds: string[];
}

/**
 * The compare tray's chips (issue 152): name and categories of the chosen products, in the order
 * asked. Unknown ids and products that redirect to a successor are left out, as on the page.
 */
export async function getCompareSummaries(ids: readonly string[]): Promise<CompareSummary[]> {
  if (!ids.length) return [];
  const res = await storeGet<{
    products: (Pick<ProductRecord, "id" | "title" | "metadata"> & {
      categories?: { id: string }[] | null;
    })[];
  }>("/store/products", {
    // `*categories`: Medusa drops `categories.id` silently (issue 735).
    query: { id: [...ids], fields: "id,title,metadata,*categories", limit: ids.length },
    noStore: true,
    timeoutMs: PRODUCT_TIMEOUT_MS,
  });
  const byId = new Map(
    (res?.products ?? []).filter((p) => !isRedirectedToSuccessor(p)).map((p) => [p.id, p]),
  );
  return ids.flatMap((id) => {
    const p = byId.get(id);
    return p ? [{ id, title: p.title, categoryIds: (p.categories ?? []).map((c) => c.id) }] : [];
  });
}

/**
 * One product by handle with the product page fields, or null (caller calls notFound()).
 * `extraTags`: pages that also show attribute rules (the "X vs Y" winners, issue 194) add
 * `tags.listing`, which the backend drops when an attribute is edited. `cached: false` for a
 * lookup that is likely a 404 (any path a visitor or bot makes up), so it adds no data cache entry.
 */
export async function getProduct(
  handle: string,
  extraTags: readonly string[] = [],
  { cached = true }: { cached?: boolean } = {},
): Promise<ProductDetailRecord | null> {
  const region = await getRegion();
  const query = { handle, fields: DETAIL_FIELDS, region_id: region.id, limit: 1 };
  // A slow backend fails the render after PRODUCT_TIMEOUT_MS instead of holding it, and every
  // request waiting on the same ISR render with it (issue 1482: a 20 s 404 live). A failed render
  // looks the product up a second time (error recovery), so the worst case is about twice this.
  const res = await storeGet<{ products: ProductDetailRecord[] }>(
    "/store/products",
    cached
      ? { query, tags: [tags.product(handle), ...extraTags], timeoutMs: PRODUCT_TIMEOUT_MS }
      : { query, noStore: true, timeoutMs: PRODUCT_TIMEOUT_MS },
  );
  return res?.products[0] ?? null;
}
