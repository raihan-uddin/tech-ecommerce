import type { Locale } from "next-intl";
import { localePath } from "../../i18n/alternates.ts";

/** The category fields the storefront reads (Medusa product_category). */
export interface CategoryRecord {
  id: string;
  name: string;
  handle: string;
  parent_category_id: string | null;
  rank?: number | null;
  /** The category's own text, written by the client in admin (the listing's intro). */
  description?: string | null;
  metadata?: Record<string, unknown> | null;
}

/** A node of the menu tree: top-level categories with their children, ordered by rank. */
export interface CategoryNode {
  id: string;
  handle: string;
  name: string;
  /** Locale-free path: "/cctv-camera" or "/cctv-camera/ip-camera" (technical-seo-spec §2). */
  path: string;
  /** Icon name from @technova/ui/icons (category metadata `icon`), if set in admin. */
  icon?: string;
  /** Home tile flag (category metadata `featured`). */
  featured: boolean;
  children: CategoryNode[];
}

const byRank = (a: CategoryRecord, b: CategoryRecord) =>
  (a.rank ?? 0) - (b.rank ?? 0) || a.name.localeCompare(b.name);

/**
 * Category name in `locale`: Bangla from metadata `name_bn` when set (until Medusa translations
 * are wired, ADR 0008 §6), else the English name.
 */
export function categoryName(c: CategoryRecord, locale: Locale): string {
  const bn = c.metadata?.name_bn;
  return locale === "bn" && typeof bn === "string" && bn.trim() ? bn : c.name;
}

/**
 * The client's intro for a category in `locale`: the Medusa description in English, metadata
 * `description_bn` in Bangla. Nothing when it is not written (never the other language's text).
 */
export function categoryIntro(c: CategoryRecord, locale: Locale): string {
  const text = locale === "bn" ? c.metadata?.description_bn : c.description;
  return typeof text === "string" ? text.trim() : "";
}

/**
 * Short plain-text note for the category header chip (issue 976): metadata `note` in English,
 * `note_bn` in Bangla. Nothing when not set for `locale` (never falls back to the other language).
 */
export function categoryNote(c: CategoryRecord, locale: Locale): string {
  const text = locale === "bn" ? c.metadata?.note_bn : c.metadata?.note;
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}

/** Hide "Prices updated …" once the last change is older than 30 days (issue 976). */
export const PRICES_UPDATED_MAX_DAYS = 30;

export type PricesUpdatedBucket =
  { kind: "today" } | { kind: "yesterday" } | { kind: "days"; days: number };

const DHAKA_TZ = "Asia/Dhaka";
const MS_PER_DAY = 86_400_000;
const CLOCK_SKEW_MS = 3_600_000;

function calendarDayNumber(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

/**
 * Relative-day bucket for the "Prices updated …" pill, using calendar days in Bangladesh time
 * (Asia/Dhaka). Returns null when unknown, invalid, in the future, or older than 30 days.
 */
export function pricesUpdatedBucket(
  iso: string | null | undefined,
  now: Date = new Date(),
  timeZone: string = DHAKA_TZ,
): PricesUpdatedBucket | null {
  if (!iso) return null;
  const updated = new Date(iso);
  if (Number.isNaN(updated.getTime())) return null;
  if (updated.getTime() - now.getTime() > CLOCK_SKEW_MS) return null;
  const diff = calendarDayNumber(now, timeZone) - calendarDayNumber(updated, timeZone);
  if (diff <= 0) return { kind: "today" };
  if (diff === 1) return { kind: "yesterday" };
  if (diff > PRICES_UPDATED_MAX_DAYS) return null;
  return { kind: "days", days: diff };
}

/** Two-level menu tree. Children whose parent is missing are dropped (they have no URL). */
export function buildCategoryTree(all: readonly CategoryRecord[], locale: Locale): CategoryNode[] {
  const node = (c: CategoryRecord, path: string): CategoryNode => ({
    id: c.id,
    handle: c.handle,
    name: categoryName(c, locale),
    path,
    icon: typeof c.metadata?.icon === "string" ? c.metadata.icon : undefined,
    featured: c.metadata?.featured === true,
    children: [],
  });
  return all
    .filter((c) => !c.parent_category_id)
    .sort(byRank)
    .map((top) => {
      const n = node(top, `/${top.handle}`);
      n.children = all
        .filter((c) => c.parent_category_id === top.id)
        .sort(byRank)
        .map((child) => node(child, `/${top.handle}/${child.handle}`));
      return n;
    });
}

/**
 * The category's id and the ids of every category below it, at any depth. The menu tree stops at
 * two levels, but products can sit deeper and a listing must include them (issue 750).
 */
export function descendantIds(all: readonly CategoryRecord[], id: string): string[] {
  const ids = new Set([id]);
  // A Set also iterates over values added during the loop, so this walks the whole subtree.
  for (const parent of ids) {
    for (const c of all) if (c.parent_category_id === parent) ids.add(c.id);
  }
  return [...ids];
}

/**
 * The search page's category tabs (T-04 198:4935, issue 979): the sub-categories that have
 * results, in menu order. A top-level category stands in for its children when none of them has
 * any (its results sit on the category itself).
 */
export function searchTabCategories(
  tree: readonly CategoryNode[],
  hasResults: (c: CategoryNode) => boolean,
): CategoryNode[] {
  return tree.filter(hasResults).flatMap((top) => {
    const children = top.children.filter(hasResults);
    return children.length ? children : [top];
  });
}

/**
 * Ids of the categories that have at least one product, directly or in a category below them:
 * `productCategoryIds` (the categories products are assigned to) plus all their ancestors.
 */
export function categoriesWithProducts(
  all: readonly CategoryRecord[],
  productCategoryIds: Iterable<string>,
): Set<string> {
  const parent = new Map(all.map((c) => [c.id, c.parent_category_id]));
  const out = new Set<string>();
  for (const start of productCategoryIds) {
    for (
      let id: string | null | undefined = start;
      id && parent.has(id) && !out.has(id);
      id = parent.get(id)
    ) {
      out.add(id);
    }
  }
  return out;
}

/**
 * Products per category, each product counted once in every category it is in and in all of
 * their ancestors. `productCategoryIds` = one list of category ids per product.
 */
export function categoryProductCounts(
  all: readonly CategoryRecord[],
  productCategoryIds: Iterable<readonly string[]>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const ids of productCategoryIds) {
    for (const id of categoriesWithProducts(all, ids)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** Tiles in the home category strip (Figma 198:42 has twelve). */
export const STRIP_TILES = 12;

/**
 * Home category strip tiles: the top-level categories only, in rank order (the tree is already
 * sorted), at most STRIP_TILES. A sub-category never appears here, so one product family is not
 * shown three times (owner, 13 Dec).
 */
export function stripTiles(tree: readonly CategoryNode[]): CategoryNode[] {
  return tree.slice(0, STRIP_TILES);
}

/**
 * The categories behind the home product tabs, their photos and the sign-in panel's photos: the
 * categories flagged `featured` in admin (leaf or top level), else the top level; then, while
 * there is room, the sub-categories with the most products (issue 963). Not the strip's list.
 */
export function tabCategories(
  tree: readonly CategoryNode[],
  counts: ReadonlyMap<string, number>,
): CategoryNode[] {
  const flagged = tree.flatMap((c) => [c, ...c.children]).filter((c) => c.featured);
  const first = (flagged.length ? flagged : [...tree]).slice(0, STRIP_TILES);
  const count = (c: CategoryNode) => counts.get(c.id) ?? 0;
  const more = tree
    .flatMap((c) => c.children)
    .filter((c) => count(c) > 0 && !first.includes(c))
    // Most products first; the menu order breaks a tie (sort is stable).
    .sort((a, b) => count(b) - count(a));
  return [...first, ...more.slice(0, STRIP_TILES - first.length)];
}

/** Locale-aware href for a locale-free path ("/cctv-camera" → "/bn/cctv-camera"). */
export function href(path: string, locale: Locale): string {
  return localePath(path, locale);
}
