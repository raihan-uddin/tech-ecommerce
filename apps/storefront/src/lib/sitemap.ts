import { campaignInSitemap } from "@technova/clients/campaign-pages";
import { campaignPath, type Campaign } from "./catalog/campaigns.ts";
import { comparisonIndexable, hasWrittenContent, type Comparison } from "./catalog/comparisons.ts";
import type { Locale } from "next-intl";
import { getAlternates, localeUrl } from "../i18n/alternates.ts";
import type { CategoryNode } from "./catalog/categories.ts";
import {
  filterPagePath,
  filterPageSlug,
  resolveFilterPages,
  type FilterPage,
  type ResolvedFilterPage,
} from "./catalog/filter-pages.ts";
import { contentIndexable, type ContentDoc } from "./content-doc.ts";
import { canonicalPath } from "@technova/clients/content-rules";
import { indexableLocales, productNoindex } from "./catalog/products.ts";
import { priceListPath, routes } from "./routes.ts";

// XML sitemaps (technical-seo-spec §6, #264, #258, issue 852): /sitemap.xml is an index of the
// child sitemaps below (price lists: issue 167). EN child sitemaps list English URLs with hreflang alternates; /sitemaps/bn.xml
// lists indexable /bn URLs only (also with reciprocal hreflang alternates). Pure functions; routes fetch data.

export const SITEMAPS = ["pages", "categories", "brands", "price-lists", "products", "bn"] as const;
export type SitemapName = (typeof SITEMAPS)[number];

export interface SitemapUrl {
  loc: string;
  /** W3C date (ISO 8601) of the real last change; omitted when unknown. */
  lastmod?: string;
  /** hreflang → absolute URL, x-default included. */
  alternates?: Record<string, string>;
}

const escapeXml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot", "'": "apos" }[c]};`,
  );

export function sitemapIndexXml(locs: readonly string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...locs.map((loc) => `<sitemap><loc>${escapeXml(loc)}</loc></sitemap>`),
    "</sitemapindex>",
  ].join("\n");
}

export function urlsetXml(urls: readonly SitemapUrl[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls.map((u) =>
      [
        "<url>",
        `<loc>${escapeXml(u.loc)}</loc>`,
        ...(u.lastmod ? [`<lastmod>${escapeXml(u.lastmod)}</lastmod>`] : []),
        ...Object.entries(u.alternates ?? {}).map(
          ([lang, href]) =>
            `<xhtml:link rel="alternate" hreflang="${escapeXml(lang)}" href="${escapeXml(href)}"/>`,
        ),
        "</url>",
      ].join(""),
    ),
    "</urlset>",
  ].join("\n");
}

/**
 * Keep only the sitemap entries whose `<loc>` belongs to `locale`, preserving each entry's full
 * reciprocal `alternates` set (issue 852 / #258).
 */
export function sitemapUrlsForLocale(
  urls: readonly SitemapUrl[],
  origin: string,
  locale: Locale,
): SitemapUrl[] {
  return urls.filter((u) => {
    const path = u.loc.startsWith(origin) ? u.loc.slice(origin.length) || "/" : u.loc;
    const isBn = path === "/bn" || path.startsWith("/bn/");
    return locale === "bn" ? isBn : !isBn;
  });
}

/** `path` in every locale, each entry carrying the full hreflang set (only for 2+ locales). */
function inEveryLocale(
  path: string,
  origin: string,
  locales: readonly Locale[],
  lastmod?: string,
): SitemapUrl[] {
  const alternates = locales.length > 1 ? getAlternates(path, origin, locales) : undefined;
  return locales.map((l) => ({
    loc: localeUrl(path, l, origin),
    ...(lastmod ? { lastmod } : {}),
    ...(alternates ? { alternates } : {}),
  }));
}

export interface ContentEntry {
  /** Locale-free path, e.g. "/privacy". */
  path: string;
  docs: Partial<Record<Locale, ContentDoc | undefined>>;
}

/**
 * The home page in every locale, plus info/policy pages (#757) in each locale whose text is
 * approved; hreflang only between approved versions (drafts are noindex).
 */
export function pageUrls(
  origin: string,
  locales: readonly Locale[],
  content: readonly ContentEntry[] = [],
): SitemapUrl[] {
  return [
    ...inEveryLocale("/", origin, locales),
    ...content.flatMap(({ path, docs }) =>
      inEveryLocale(
        path,
        origin,
        locales.filter((l) => contentIndexable(docs[l])),
      ),
    ),
  ];
}

/**
 * The deals page (issue 1073), in every locale, only while a flash deal is live: without one the
 * page is noindex and says there is no deal, so it is left out.
 */
export function dealsUrls(origin: string, locales: readonly Locale[], live: boolean): SitemapUrl[] {
  return live ? inEveryLocale(routes.deals, origin, locales) : [];
}

/**
 * The offers hub (issue 243), in every locale, only while something runs (a live campaign or
 * flash deal): empty, it is noindex.
 */
export function offersUrls(
  origin: string,
  locales: readonly Locale[],
  live: boolean,
): SitemapUrl[] {
  return live ? inEveryLocale(routes.offers, origin, locales) : [];
}

/**
 * Campaign pages (issue 244), in every locale, while live and for a while after the end
 * (`campaignInSitemap`): an upcoming page is noindex; an ended one stays up but leaves the list.
 */
export function campaignUrls(
  campaigns: readonly Pick<Campaign, "slug" | "startsAt" | "endsAt">[],
  origin: string,
  locales: readonly Locale[],
  now: number,
): SitemapUrl[] {
  return campaigns
    .filter((c) => campaignInSitemap(c, now))
    .flatMap((c) => inEveryLocale(campaignPath(c.slug), origin, locales));
}

/**
 * The package builder hub (issue 575), in every locale, only while the builder is switched on:
 * off, the page is a 404. Its tool pages (quick quote, the builder itself) are noindex.
 */
export function builderUrls(origin: string, locales: readonly Locale[], on: boolean): SitemapUrl[] {
  return on ? inEveryLocale(routes.builder, origin, locales) : [];
}

/**
 * Every category and sub-category that has products (`withProducts`: its id is in the set), in
 * every locale (/bn category pages are indexable). An empty category page is noindex, so it is
 * left out (issue 798).
 */
export function categoryUrls(
  tree: readonly CategoryNode[],
  origin: string,
  locales: readonly Locale[],
  withProducts: ReadonlySet<string>,
  lastmod: (id: string) => string | undefined = () => undefined,
): SitemapUrl[] {
  return tree
    .flatMap((top) => [top, ...top.children])
    .filter((c) => withProducts.has(c.id))
    .flatMap((c) => inEveryLocale(c.path, origin, locales, lastmod(c.id)));
}

/**
 * The curated filter landing pages (technical-seo-spec §5) that are published and have products,
 * in every locale; they belong to the categories sitemap. `hasProducts(category id, slug, page)`
 * is the page's own noindex rule: an empty one is left out. An unpublished page is left out too.
 */
export function filterPageUrls(
  pages: readonly FilterPage[],
  tree: readonly CategoryNode[],
  origin: string,
  locales: readonly Locale[],
  hasProducts: (categoryId: string, slug: string, page?: ResolvedFilterPage) => boolean,
  redirects: ReadonlyMap<string, string> | readonly { from_path: string; to_path: string }[] = [],
): SitemapUrl[] {
  const nodes = tree.flatMap((top) => [top, ...top.children]);
  // The file stores the category handle. Resolve to the id so a rename keeps the new path.
  return resolveFilterPages(pages, nodes, redirects).flatMap((p) => {
    const node = nodes.find((n) => n.id === p.categoryId);
    const slug = filterPageSlug(p);
    return node && slug && p.published !== false && hasProducts(node.id, slug, p)
      ? inEveryLocale(filterPagePath(node.path, slug), origin, locales)
      : [];
  });
}

const STORE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Store locator and showroom pages (issue 932). A locale is listed only when that locale has a
 * published address, so an empty locator stays out of the sitemap. hreflang only between the
 * locales that share a slug.
 */
export function storeUrls(
  slugsByLocale: Partial<Record<Locale, string | undefined>>,
  origin: string,
  locales: readonly Locale[],
): SitemapUrl[] {
  const present = locales.flatMap((locale) => {
    const slug = slugsByLocale[locale];
    return slug && STORE_SLUG.test(slug) ? [{ locale, slug }] : [];
  });
  if (!present.length) return [];
  const bySlug = new Map<string, Locale[]>();
  for (const row of present) {
    const list = bySlug.get(row.slug) ?? [];
    list.push(row.locale);
    bySlug.set(row.slug, list);
  }
  return [
    ...inEveryLocale(
      "/stores",
      origin,
      present.map((row) => row.locale),
    ),
    ...[...bySlug.entries()].flatMap(([slug, locs]) =>
      inEveryLocale(`/stores/${slug}`, origin, locs),
    ),
  ];
}

/**
 * The A–Z index (/brands) and the brand pages /brand/{handle} (§2), in every locale.
 * No brands with products: the index is left out too (it would list nothing).
 */
export function brandUrls(
  handles: readonly string[],
  origin: string,
  locales: readonly Locale[],
): SitemapUrl[] {
  if (!handles.length) return [];
  return ["/brands", ...handles.map((h) => `/brand/${h}`)].flatMap((path) =>
    inEveryLocale(path, origin, locales),
  );
}

/**
 * The price lists /price-list/{handle} (§2) of every category and sub-category with a priced
 * product (`withPrices`: its id is in the set), in every locale. A category without one has no
 * price list (the page answers 404).
 */
export function priceListUrls(
  tree: readonly CategoryNode[],
  origin: string,
  locales: readonly Locale[],
  withPrices: ReadonlySet<string>,
): SitemapUrl[] {
  return tree
    .flatMap((top) => [top, ...top.children])
    .filter((c) => withPrices.has(c.id))
    .flatMap((c) => inEveryLocale(priceListPath(c.handle), origin, locales));
}

export interface SitemapProduct {
  handle: string;
  brand?: { handle?: string | null } | null;
  updated_at?: string | null;
  thumbnail?: string | null;
  metadata?: Record<string, unknown> | null;
  categories?: { id: string }[] | null;
  /** Present only on the raw Store API row, before slimming. */
  attribute_values?:
    | {
        value_text?: string | null;
        value_list?: string[] | null;
        value_number?: unknown;
        value_bool?: boolean | null;
        attribute?: { key?: string | null } | null;
      }[]
    | null;
  /** Compact spec values, only when the product had attribute values. */
  attrs?: Record<string, string[]>;
}

/** Spec values the attribute landing sitemap needs, as the filter page stores them. */
function sitemapAttrs(
  rows: SitemapProduct["attribute_values"],
): Record<string, string[]> | undefined {
  if (!rows?.length) return undefined;
  const out: Record<string, string[]> = {};
  for (const row of rows) {
    const key = row.attribute?.key;
    if (!key) continue;
    const values: string[] = [];
    if (row.value_list?.length) values.push(...row.value_list.map(String));
    else if (row.value_text) values.push(row.value_text);
    else if (row.value_bool !== null && row.value_bool !== undefined) {
      values.push(row.value_bool ? "true" : "false");
    } else if (row.value_number !== null && row.value_number !== undefined) {
      const n = Number(row.value_number);
      if (Number.isFinite(n)) values.push(String(n));
    }
    if (values.length) out[key] = values;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The metadata keys read from a SitemapProduct: the noindex & redirect rules (`productNoindex`). */
const SITEMAP_METADATA = [
  "seo_noindex",
  "needs_photo",
  "manufacturer_discontinued",
  "redirect_to_successor",
  "successor_id",
  // A canonical override (issue 304): the page points elsewhere, so it is not listed.
  "canonical_url",
] as const;

/**
 * Only the fields a SitemapProduct is read for. The Store API answers `*categories` with whole
 * category records and `metadata` with the product's full copy (~17 KB a product in the first live shop,
 * ~3.5 MB per page of 200), which Next's data cache refuses (2 MB limit), so every render fetched
 * the catalogue again (issue 1098). Slimmed, the whole catalogue is a few hundred KB.
 */
export function slimSitemapProduct(p: SitemapProduct): SitemapProduct {
  const meta = p.metadata ?? {};
  const kept = SITEMAP_METADATA.filter((k) => k in meta).map((k) => [k, meta[k]] as const);
  const attrs = sitemapAttrs(p.attribute_values) ?? p.attrs;
  return {
    handle: p.handle,
    ...(p.brand?.handle ? { brand: { handle: p.brand.handle } } : {}),
    ...(p.updated_at ? { updated_at: p.updated_at } : {}),
    ...(p.thumbnail ? { thumbnail: p.thumbnail } : {}),
    ...(kept.length ? { metadata: Object.fromEntries(kept) } : {}),
    ...(p.categories ? { categories: p.categories.map((c) => ({ id: c.id })) } : {}),
    ...(attrs ? { attrs } : {}),
  };
}

/**
 * Indexable products only: never a noindex one (`productNoindex`, the product page's own rule:
 * flagged `seo_noindex` or no photo), never one whose canonical points at another page (issue
 * 304: the sitemap lists canonical URLs only), never a handle that a
 * category owns (the category page wins that URL). /bn product pages are noindex until translated
 * (HANDOFF §2), so products are listed in English without a hreflang set.
 */
export function productUrls(
  products: readonly SitemapProduct[],
  origin: string,
  locales: readonly Locale[],
  categoryHandles: ReadonlySet<string>,
): SitemapUrl[] {
  return products
    .filter(
      (p) =>
        !categoryHandles.has(p.handle) && canonicalPath(p.metadata?.canonical_url) === undefined,
    )
    .flatMap((p) => {
      const indexable = indexableLocales(productNoindex(p), locales);
      if (!indexable.length) return [];
      const lastmod = p.updated_at ?? undefined;
      return indexable.length > 1
        ? inEveryLocale(`/${p.handle}`, origin, indexable, lastmod)
        : [
            {
              loc: localeUrl(`/${p.handle}`, indexable[0]!, origin),
              ...(lastmod ? { lastmod } : {}),
            },
          ];
    });
}

/**
 * "X vs Y" comparison pages (issue 194) in every locale, each at its canonical path: only those
 * staff wrote and whose two products are indexable (`comparisonIndexable`, the page's own robots
 * rule), so the sitemap and the page cannot disagree. A product missing from the catalogue leaves it out.
 */
export function comparisonUrls(
  comparisons: readonly Comparison[],
  products: readonly SitemapProduct[],
  origin: string,
  locales: readonly Locale[],
): SitemapUrl[] {
  const noindex = new Map(products.map((p) => [p.handle, productNoindex(p)]));
  return comparisons.flatMap((c) => {
    const [a, b] = [noindex.get(c.a), noindex.get(c.b)];
    if (a === undefined || b === undefined || !comparisonIndexable(a, b, hasWrittenContent(c)))
      return [];
    return inEveryLocale(c.path, origin, locales, c.updatedAt || undefined);
  });
}
