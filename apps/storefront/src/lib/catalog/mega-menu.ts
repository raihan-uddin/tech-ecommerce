import type { Client } from "@technova/clients";
import type { Locale } from "next-intl";
import { brandPath } from "../routes.ts";
import {
  categoriesWithProducts,
  categoryProductCounts,
  href,
  type CategoryNode,
  type CategoryRecord,
} from "./categories.ts";
import {
  filterPagePath,
  findFilterPage,
  resolveFilterPages,
  type FilterPage,
  type ResolvedFilterPage,
} from "./filter-pages.ts";

// Desktop mega menu data (F-07b 252:44870, #878). Pure: every column, count, brand link and
// optional promo tile is derived from the live category tree, catalogue products, active brands
// and client config — never hard-coded client values or unbacked links.

export const MAX_MENU_BRANDS = 6;
/** Split a flat sub-category list into two balanced columns once it passes this count. */
export const SUBCATEGORY_SPLIT = 7;

export type MenuPromoConfig = Client["home"]["menuPromos"][number];

export interface MegaMenuLink {
  label: string;
  href: string;
  /** Product count when > 0; omitted when zero or catalogue counts are unavailable. */
  count?: number | undefined;
}

export interface MegaMenuColumn {
  id: string;
  heading: string;
  links: MegaMenuLink[];
}

export interface MegaMenuPromo {
  /** Icon name of the promoted category (its metadata `icon`), when set in admin. */
  icon?: string | undefined;
  eyebrow?: string | undefined;
  title: string;
  subtitle?: string | undefined;
  cta: { label: string; href: string };
}

export interface MegaMenuData {
  columns: MegaMenuColumn[];
  promo: MegaMenuPromo | null;
  summary: string;
  totalProducts: number;
  brandCount: number;
}

export interface MegaMenuProduct {
  categories?: { id: string }[] | null | undefined;
  brand?: { handle?: string | null | undefined } | null | undefined;
}

export interface MegaMenuBrand {
  handle: string;
  name: string;
}

export interface MegaMenuLabels {
  categories: string;
  moreCategories: string;
  topBrands: string;
  browse: string;
  inStock: string;
  newest: string;
  priceLow: string;
  priceHigh: string;
  help: string;
  summaryFull: (count: number, brands: number) => string;
  summaryCount: (count: number, category: string) => string;
  summarySubs: (count: number) => string;
}

export interface BuildMegaMenusInput {
  categories: readonly CategoryRecord[];
  tree: readonly CategoryNode[];
  products: readonly MegaMenuProduct[];
  brands: readonly MegaMenuBrand[];
  filterPages: readonly FilterPage[];
  /** Admin redirects, so a renamed category's landing link uses the category id (issue 1042). */
  redirects?: ReadonlyMap<string, string> | readonly { from_path: string; to_path: string }[];
  menuPromos: readonly MenuPromoConfig[];
  helpLinks: readonly MegaMenuLink[];
  locale: Locale;
  labels: MegaMenuLabels;
  /**
   * The shop hides sold-out products from listings (issue 817; `products` are already the listed
   * ones): a sub-category with none is not linked, and a category with none has no panel.
   */
  hideEmpty?: boolean;
}

/**
 * Where a brand link inside a category's panel goes. The category filtered by that brand when
 * that page exists: a curated landing page `/{category}/{brand}` (filter-pages.ts), which shows
 * the brand's products of this category with or without the search index. Any other brand goes to
 * its brand page `/brand/{handle}`: `?brand=` on a category only filters when the index answers.
 */
export function menuBrandPath(
  category: { id?: string; handle?: string; path: string },
  brand: string,
  pages: readonly (FilterPage | ResolvedFilterPage)[],
): string {
  const hit =
    (category.id ? findFilterPage(category.id, brand, pages) : undefined) ??
    (category.handle ? findFilterPage(category.handle, brand, pages) : undefined);
  return hit ? filterPagePath(category.path, brand) : brandPath(brand);
}

const pick = (v: { en: string; bn?: string | undefined }, locale: Locale) =>
  (locale === "bn" && v.bn?.trim()) || v.en;

function menuGroupOf(rec: CategoryRecord | undefined, locale: Locale): string | null {
  const raw = rec?.metadata?.menu_group;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (raw && typeof raw === "object") {
    const obj = raw as { en?: unknown; bn?: unknown };
    const bn = typeof obj.bn === "string" ? obj.bn.trim() : "";
    const en = typeof obj.en === "string" ? obj.en.trim() : "";
    return (locale === "bn" ? bn || en : en) || null;
  }
  return null;
}

function subcategoryColumns(
  top: CategoryNode,
  byId: ReadonlyMap<string, CategoryRecord>,
  counts: ReadonlyMap<string, number>,
  locale: Locale,
  labels: MegaMenuLabels,
  hideEmpty = false,
): MegaMenuColumn[] {
  // Under `hide`, a sub-category with nothing listed is not linked (issue 817).
  const shown = hideEmpty ? top.children.filter((c) => (counts.get(c.id) ?? 0) > 0) : top.children;
  const toLink = (child: CategoryNode): MegaMenuLink => {
    const count = counts.get(child.id) ?? 0;
    return {
      label: child.name,
      href: href(child.path, locale),
      ...(count > 0 ? { count } : {}),
    };
  };

  const groups = new Map<string, MegaMenuLink[]>();
  let hasExplicitGroup = false;
  for (const child of shown) {
    const group = menuGroupOf(byId.get(child.id), locale);
    if (group) hasExplicitGroup = true;
    const key = group ?? labels.categories;
    const list = groups.get(key) ?? [];
    list.push(toLink(child));
    groups.set(key, list);
  }

  if (hasExplicitGroup) {
    return [...groups.entries()].map(([heading, links], i) => ({
      id: `${top.id}-group-${i}`,
      heading,
      links,
    }));
  }

  const all = shown.map(toLink);
  if (all.length > SUBCATEGORY_SPLIT) {
    const mid = Math.ceil(all.length / 2);
    return [
      { id: `${top.id}-cats-0`, heading: labels.categories, links: all.slice(0, mid) },
      { id: `${top.id}-cats-1`, heading: labels.moreCategories, links: all.slice(mid) },
    ];
  }
  return [{ id: `${top.id}-cats`, heading: labels.categories, links: all }];
}

/**
 * Build the mega menu content for every top-level category that has sub-categories.
 * Returned as a plain record keyed by top-level category id (serialisable across RSC boundaries).
 */
export function buildMegaMenus({
  categories,
  tree,
  products,
  brands,
  filterPages,
  redirects = [],
  menuPromos,
  helpLinks,
  locale,
  labels,
  hideEmpty = false,
}: BuildMegaMenusInput): Record<string, MegaMenuData> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const brandNames = new Map(brands.map((b) => [b.handle, b.name]));
  const allNodes = tree.flatMap((top) => [top, ...top.children]);
  const pages = resolveFilterPages(filterPages, allNodes, redirects);
  const nodeByHandle = new Map(allNodes.map((n) => [n.handle, n]));

  const counts = categoryProductCounts(
    categories,
    products.map((p) => (p.categories ?? []).map((c) => c.id)),
  );

  // Per top-level category: active brand handle → product count.
  const topIds = new Set(tree.map((t) => t.id));
  const brandCounts = new Map<string, Map<string, number>>();
  for (const p of products) {
    const bHandle = p.brand?.handle;
    if (!bHandle || !brandNames.has(bHandle)) continue;
    const catIds = (p.categories ?? []).map((c) => c.id);
    for (const id of categoriesWithProducts(categories, catIds)) {
      if (!topIds.has(id)) continue;
      let map = brandCounts.get(id);
      if (!map) {
        map = new Map();
        brandCounts.set(id, map);
      }
      map.set(bHandle, (map.get(bHandle) ?? 0) + 1);
    }
  }

  const out: Record<string, MegaMenuData> = {};

  for (const top of tree) {
    if (!top.children.length) continue;

    const totalProducts = counts.get(top.id) ?? 0;
    if (hideEmpty && !totalProducts) continue;

    // Optional promo tile from client config: shown only when the target category exists.
    const promoCfg = menuPromos.find((p) => p.menuCategory === top.handle);
    const promoTarget = promoCfg ? nodeByHandle.get(promoCfg.category) : undefined;
    const promo: MegaMenuPromo | null =
      promoCfg && promoTarget
        ? {
            ...(promoTarget.icon ? { icon: promoTarget.icon } : {}),
            ...(promoCfg.eyebrow ? { eyebrow: pick(promoCfg.eyebrow, locale) } : {}),
            title: pick(promoCfg.title, locale),
            ...(promoCfg.subtitle ? { subtitle: pick(promoCfg.subtitle, locale) } : {}),
            cta: { label: pick(promoCfg.cta, locale), href: href(promoTarget.path, locale) },
          }
        : null;

    // Cap grouped columns at 4 when a promo tile occupies the 5th column (5 total), else 5.
    // Every sub-category must stay reachable: when a category has more groups than fit, fold the
    // overflow groups into the final "More categories" column rather than dropping any child.
    const maxCols = promo ? 4 : 5;
    const subCols = subcategoryColumns(top, byId, counts, locale, labels, hideEmpty);
    const keptSubCols: MegaMenuColumn[] =
      subCols.length > maxCols
        ? [
            ...subCols.slice(0, maxCols - 1),
            {
              id: `${top.id}-cats-more`,
              heading: labels.moreCategories,
              links: subCols.slice(maxCols - 1).flatMap((col) => col.links),
            },
          ]
        : subCols;

    const extras: MegaMenuColumn[] = [];

    // Brands active in this category, most products first. ("All N brands" links to /brands once
    // that directory route lands in #1004; omitted until then so it never points at the wrong page.)
    const catBrands = [...(brandCounts.get(top.id)?.entries() ?? [])]
      .map(([handle, count]) => ({ handle, name: brandNames.get(handle)!, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    if (catBrands.length > 0) {
      extras.push({
        id: `${top.id}-brands`,
        heading: labels.topBrands,
        links: catBrands.slice(0, MAX_MENU_BRANDS).map((b) => ({
          label: b.name,
          href: href(menuBrandPath(top, b.handle, pages), locale),
          count: b.count,
        })),
      });
    }

    // Working listing views (sort & in-stock work with both Meilisearch and Store API fallback).
    if (totalProducts > 0) {
      const base = href(top.path, locale);
      extras.push({
        id: `${top.id}-browse`,
        heading: labels.browse,
        links: [
          { label: labels.inStock, href: `${base}?in_stock=1` },
          { label: labels.newest, href: `${base}?sort=newest` },
          { label: labels.priceLow, href: `${base}?sort=price_asc` },
          { label: labels.priceHigh, href: `${base}?sort=price_desc` },
        ],
      });
    }

    if (helpLinks.length > 0) {
      extras.push({
        id: `${top.id}-help`,
        heading: labels.help,
        links: [...helpLinks],
      });
    }

    const trimmed = [...keptSubCols, ...extras.slice(0, Math.max(0, maxCols - keptSubCols.length))];

    const summary =
      totalProducts > 0 && catBrands.length > 0
        ? labels.summaryFull(totalProducts, catBrands.length)
        : totalProducts > 0
          ? labels.summaryCount(totalProducts, top.name)
          : labels.summarySubs(top.children.length);

    out[top.id] = {
      columns: trimmed,
      promo,
      summary,
      totalProducts,
      brandCount: catBrands.length,
    };
  }

  return out;
}

/** A panel column as the page shows it: counts already formatted (digits shown, words spoken). */
export interface MegaColumnView {
  id: string;
  heading: string;
  links: { label: string; href: string; count?: { shown: string; spoken: string } }[];
}

/** One panel's columns around the server-rendered brand column (issue 1455). */
export interface MegaPanelColumns {
  /** The columns before the brand column (all of them when the panel has none). */
  before: MegaColumnView[];
  /** The brand links: always in the page's HTML, so brand landing pages are crawlable sitewide. */
  brands: MegaColumnView | null;
  after: MegaColumnView[];
}

export function columnView(
  col: MegaMenuColumn,
  count: (n: number) => { shown: string; spoken: string },
): MegaColumnView {
  return {
    id: col.id,
    heading: col.heading,
    links: col.links.map((link) => ({
      label: link.label,
      href: link.href,
      ...(link.count === undefined ? {} : { count: count(link.count) }),
    })),
  };
}

/** Splits a panel's columns at its generated Top brands column (`<id>-brands`). */
export function splitPanelColumns(
  columns: readonly MegaMenuColumn[],
  count: (n: number) => { shown: string; spoken: string },
): MegaPanelColumns {
  const at = columns.findIndex((col) => col.id.endsWith("-brands"));
  const view = (cols: readonly MegaMenuColumn[]) => cols.map((col) => columnView(col, count));
  if (at < 0) return { before: view(columns), brands: null, after: [] };
  return {
    before: view(columns.slice(0, at)),
    brands: columnView(columns[at]!, count),
    after: view(columns.slice(at + 1)),
  };
}

/**
 * The panel of one top-level category: its built menu, or (none built for it, e.g. a CMS
 * category) one column of its sub-categories. Shared by the header (the panel's footer) and the
 * columns route, so both describe the same panel.
 */
export function panelMenu(
  category: CategoryNode,
  megaMenus: Record<string, MegaMenuData> | undefined,
  locale: Locale,
  labels: { categories: string; summarySubs: (count: number) => string },
): MegaMenuData {
  return (
    megaMenus?.[category.id] ?? {
      columns: [
        {
          id: `${category.id}-cats`,
          heading: labels.categories,
          links: category.children.map((s) => ({ label: s.name, href: href(s.path, locale) })),
        },
      ],
      promo: null,
      summary: labels.summarySubs(category.children.length),
      totalProducts: 0,
      brandCount: 0,
    }
  );
}
