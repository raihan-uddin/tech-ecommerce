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

/** Locale-aware href for a locale-free path ("/cctv-camera" → "/bn/cctv-camera"). */
export function href(path: string, locale: Locale): string {
  return localePath(path, locale);
}
