import { seriesLink } from "@technova/clients/content-rules";
import type { Locale } from "next-intl";
import {
  buildCategoryTree,
  categoryName,
  descendantIds,
  type CategoryRecord,
} from "./categories.ts";
import { filterPagePath, resolveFilterPages, type FilterPage } from "./filter-pages.ts";
import type { CardProduct } from "./products.ts";

// Brand hub (T-08 198:8135) and the A–Z index (F-09 252:44101). Derived from the catalogue, the
// brand's own `content` that staff set in admin (badges, series chips, best-seller pick; issue
// 165) and real sales. A section with no data is left out by the caller: no claim is shown
// without data. Warranty and site-survey stats are not shown (no data for them).

/** Best-sellers shown (T-08 198:8211: five cards; M27 shows the first four). */
export const BEST_SELLERS_SHOWN = 5;
/** Fewer products with sales than this (after leaving out the ones not in stock): no ranking. */
export const BEST_SELLERS_MIN = 3;

/** The badges staff ticked on the brand (issue 165): only `true` shows a badge. */
export function brandBadges(content: Record<string, unknown> | null | undefined) {
  return {
    officialPartner: content?.official_partner === true,
    genuine: content?.genuine === true,
  };
}

export interface BrandSeriesChip {
  label: string;
  /** Locale-free path of a page of this shop (a filtered category or a search). */
  path: string;
}

/**
 * The brand's series chips (issue 165) in `locale`: the Bangla label falls back to the English
 * one; a chip without a label or with a link the admin rule would refuse is left out.
 */
export function brandSeries(
  content: Record<string, unknown> | null | undefined,
  locale: Locale,
): BrandSeriesChip[] {
  const raw = content?.series;
  if (!Array.isArray(raw)) return [];
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return raw.flatMap((row) => {
    const r = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
    const l = (r.label && typeof r.label === "object" ? r.label : {}) as Record<string, unknown>;
    const label = (locale === "bn" && text(l.bn)) || text(l.en);
    const path = seriesLink(r.href);
    return label && path ? [{ label, path }] : [];
  });
}

/**
 * The staff pick of product handles (issue 165), in order: only the brand's own products
 * (`ownHandles`). The admin refuses other handles; this keeps a product later moved to another
 * brand off the page too.
 */
export function brandPick(
  content: Record<string, unknown> | null | undefined,
  ownHandles: ReadonlySet<string>,
): string[] {
  const raw = content?.best_sellers;
  return Array.isArray(raw)
    ? raw.filter((h): h is string => typeof h === "string" && ownHandles.has(h))
    : [];
}

const sellable = (p: CardProduct) =>
  (p.stock === "in_stock" || p.stock === "low_stock") && !p.discontinued;

/**
 * The best-sellers section (issue 165, owner 19 Dec 2026). `ranked`: the brand's products with
 * sales in the last 30 days, best first; `pick`: the staff's own products. Only products in
 * stock count. At least `BEST_SELLERS_MIN` ranked ones: the ranking. Otherwise the pick, when
 * staff set one and any of it is in stock; else nothing (the section is left out).
 */
export function bestSellersSection(
  ranked: readonly CardProduct[],
  pick: readonly CardProduct[],
): { kind: "sales" | "pick"; items: CardProduct[] } | null {
  const sold = ranked.filter(sellable);
  if (sold.length >= BEST_SELLERS_MIN) {
    return { kind: "sales", items: sold.slice(0, BEST_SELLERS_SHOWN) };
  }
  const picked = pick.filter(sellable).slice(0, BEST_SELLERS_SHOWN);
  return picked.length ? { kind: "pick", items: picked } : null;
}

export const BRAND_LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"] as const;

/** Longest brand search, same cap as the catalogue search box. */
export const BRAND_SEARCH_MAX = 100;

export interface BrandHubProduct {
  brandHandle?: string | null;
  thumbnail?: string | null;
  /** `metadata.needs_photo`: the thumbnail is not a photo to show. */
  needsPhoto?: boolean;
  categoryIds: readonly string[];
}

export interface BrandCategoryTile {
  handle: string;
  name: string;
  /** Locale-free path of the curated landing page (`/{category path}/{brand}`). */
  path: string;
  /** A product photo from that category, or null when every product lacks one. */
  image: string | null;
}

/**
 * Category tiles for one brand: its curated landing pages (technical-seo-spec §5) that have at
 * least one of its products in that category or below it. Those URLs list only this brand with
 * or without the search index. A category that merely contains the brand is not linked: the
 * `?brand=` filter is ignored when the index is down, so the page would show other brands.
 */
export function brandCategoryTiles(input: {
  brand: string;
  categories: readonly CategoryRecord[];
  locale: Locale;
  products: readonly BrandHubProduct[];
  filterPages: readonly FilterPage[];
  /** Admin redirects, so a renamed category still tiles its landing page (issue 1042). */
  redirects?: ReadonlyMap<string, string> | readonly { from_path: string; to_path: string }[];
}): BrandCategoryTile[] {
  const nodes = buildCategoryTree(input.categories, input.locale).flatMap((top) => [
    top,
    ...top.children,
  ]);
  const mine = input.products.filter((p) => p.brandHandle === input.brand);
  const imageFor = (categoryId: string): string | null => {
    const ids = new Set(descendantIds(input.categories, categoryId));
    for (const p of mine) {
      if (p.needsPhoto || !p.thumbnail) continue;
      if (p.categoryIds.some((id) => ids.has(id))) return p.thumbnail;
    }
    return null;
  };
  const pages = resolveFilterPages(input.filterPages, nodes, input.redirects ?? []).filter(
    (p) => p.brand === input.brand && p.published !== false,
  );
  const tiles: BrandCategoryTile[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    if (!pages.some((p) => p.categoryId === node.id)) continue;
    const ids = new Set(descendantIds(input.categories, node.id));
    if (!mine.some((p) => p.categoryIds.some((id) => ids.has(id)))) continue;
    const path = filterPagePath(node.path, input.brand);
    if (seen.has(path)) continue;
    seen.add(path);
    tiles.push({ handle: node.handle, name: node.name, path, image: imageFor(node.id) });
  }
  return tiles;
}

/**
 * The categories a brand's products are filed in, most products first (ties by name), as the
 * brand page's meta description lists them. Names in `locale`; at most `limit`.
 */
export function brandTopCategories(input: {
  brand: string;
  categories: readonly CategoryRecord[];
  locale: Locale;
  products: readonly BrandHubProduct[];
  limit?: number;
}): string[] {
  const byId = new Map(input.categories.map((c) => [c.id, c]));
  const counts = new Map<string, number>();
  for (const p of input.products) {
    if (p.brandHandle !== input.brand) continue;
    for (const id of new Set(p.categoryIds)) {
      const c = byId.get(id);
      if (!c) continue;
      const name = categoryName(c, input.locale);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b, "en"))
    .slice(0, input.limit ?? 3)
    .map(([name]) => name);
}

/**
 * Logo URL the page can put in an img src, or null so the tile shows the brand name.
 * Same-origin paths, or https on the client's domains and their subdomains. That is the
 * img-src list in contentSecurityPolicy (`'self'` plus `https://<domain>` and
 * `https://*.<domain>`). Any other host would render as a broken image.
 */
export function brandLogoSrc(
  url: string | null | undefined,
  domains: readonly string[],
): string | null {
  if (!url) return null;
  const value = url.trim();
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  let host: string;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return null;
    host = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
  const allowed = domains.some((raw) => {
    const domain = raw.trim().toLowerCase().replace(/\.+$/, "");
    return domain !== "" && (host === domain || host.endsWith(`.${domain}`));
  });
  return allowed ? value : null;
}

export function brandProductCounts(
  products: readonly { brandHandle?: string | null }[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of products) {
    if (!p.brandHandle) continue;
    counts.set(p.brandHandle, (counts.get(p.brandHandle) ?? 0) + 1);
  }
  return counts;
}

export interface BrandIndexItem {
  name: string;
  handle: string;
  count: number;
}

export interface BrandGroup {
  /** "A"–"Z", or "#" when the name does not start with a Latin letter. */
  letter: string;
  brands: BrandIndexItem[];
}

/** The trimmed `?q=` for the A–Z page. */
export function brandSearchQuery(raw: string | string[] | undefined): string {
  const q = Array.isArray(raw) ? raw[0] : raw;
  return (q ?? "").replace(/\s+/g, " ").trim().slice(0, BRAND_SEARCH_MAX);
}

const letterOf = (name: string) => {
  const ch = name.trim().charAt(0).toLocaleUpperCase("en");
  return /^[A-Z]$/.test(ch) ? ch : "#";
};

/**
 * Brands grouped for the A–Z index, after a case-insensitive name search. "#" (names that do
 * not start with A–Z) comes first. Letters with nothing in them are absent.
 */
export function brandGroups(
  brands: readonly BrandIndexItem[],
  query: string,
): { groups: BrandGroup[]; activeLetters: string[] } {
  const q = query.trim().toLocaleLowerCase("en");
  const matched = brands
    .filter((b) => !q || b.name.toLocaleLowerCase("en").includes(q))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  const buckets = new Map<string, BrandIndexItem[]>();
  for (const b of matched) {
    const letter = letterOf(b.name);
    const list = buckets.get(letter) ?? [];
    list.push(b);
    buckets.set(letter, list);
  }
  const order = ["#", ...BRAND_LETTERS];
  const groups = order
    .filter((letter) => buckets.has(letter))
    .map((letter) => ({ letter, brands: buckets.get(letter)! }));
  return {
    groups,
    activeLetters: BRAND_LETTERS.filter((letter) => buckets.has(letter)),
  };
}

/** In-page id of a letter group. "#" has no safe fragment on its own. */
export function brandLetterId(letter: string): string {
  return letter === "#" ? "brand-letter-other" : `brand-letter-${letter}`;
}
