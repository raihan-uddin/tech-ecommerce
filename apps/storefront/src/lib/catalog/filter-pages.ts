// Indexable filter landing pages (technical-seo-spec §5; issues 311, 704, 859). Every filter URL
// is `noindex,follow` except the list staff keep in admin (Categories, "Filter pages for Google"):
// one category + one brand (`/{category path}/{brand}`, e.g. /cctv-camera/dahua) or one attribute
// value (`/{category path}/{slug}`, e.g. /cctv-camera/4mp). A published page with products is
// indexable, self-canonical and in the sitemap. An unpublished page still opens, noindex, and
// its canonical is the category. The list is read from `GET /store/filter-pages`.

import type { Locale } from "next-intl";
import { enumDisplay } from "./product-detail.ts";

export interface FilterPageText {
  en: string;
  bn: string;
}

/** The attribute value a landing page filters by. Absent on a brand page. */
export interface FilterPageAttribute {
  key: string;
  value: string;
  unit: string | null;
  name: FilterPageText;
  value_label: FilterPageText;
}

export interface FilterPage {
  /** Category handle (top level or sub-category). Kept as written; lookup uses the category id. */
  category: string;
  /** Brand handle. Null on an attribute-value page. */
  brand: string | null;
  /** Last URL segment. A brand page's segment is the brand handle when this is omitted. */
  slug?: string;
  /** Staff marked it indexable. Omitted means published, so older lists keep working. */
  published?: boolean;
  attribute?: FilterPageAttribute | null;
  /** Unique text shown under the heading, per locale. */
  intro: FilterPageText;
  seo_title?: FilterPageText | null;
  h1?: FilterPageText | null;
  seo_description?: FilterPageText | null;
  /**
   * The Store API's answer: a published product with this brand or value is in the category or
   * under it. The sitemap reads it for attribute pages, so the catalogue walk carries no specs.
   */
  hasProducts?: boolean;
}

/** The last segment of a landing page, brand handle or attribute slug. */
export function filterPageSlug(page: {
  slug?: string | undefined;
  brand: string | null;
}): string | null {
  return page.slug || page.brand || null;
}

/** Text staff typed for this language. Empty keeps the template. */
export function filterPageText(
  pair: FilterPageText | null | undefined,
  locale: "en" | "bn",
): string | undefined {
  const text = pair?.[locale]?.trim();
  return text || undefined;
}

/** A category the storefront can place a landing page under. `path` is locale-free. */
export interface CategoryPathRef {
  id: string;
  handle: string;
  path: string;
}

/** A filter page tied to the category that owns it now, after handle renames (issue 1042). */
export interface ResolvedFilterPage extends FilterPage {
  categoryId: string;
}

/**
 * The Store API's list as the storefront uses it. Each page comes with its category's id, so a
 * renamed category keeps its pages. An entry without handles or an intro is left out.
 */
function textPair(value: unknown): FilterPageText | null {
  if (!value || typeof value !== "object") return null;
  const pair = value as { en?: unknown; bn?: unknown };
  return typeof pair.en === "string" && typeof pair.bn === "string"
    ? { en: pair.en, bn: pair.bn }
    : null;
}

function attributeOf(value: unknown): FilterPageAttribute | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const name = textPair(row.name);
  const valueLabel = textPair(row.value_label);
  if (typeof row.key !== "string" || typeof row.value !== "string" || !name || !valueLabel) {
    return null;
  }
  return {
    key: row.key,
    value: row.value,
    unit: typeof row.unit === "string" ? row.unit : null,
    name,
    value_label: valueLabel,
  };
}

export function toFilterPages(raw: unknown): ResolvedFilterPage[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const p = (item ?? {}) as Record<string, unknown>;
    const intro = textPair(p.intro);
    const brand = typeof p.brand === "string" ? p.brand : null;
    const attribute = attributeOf(p.attribute);
    const slug = typeof p.slug === "string" && p.slug ? p.slug : brand;
    return typeof p.category_id === "string" &&
      typeof p.category === "string" &&
      intro &&
      slug &&
      (brand || attribute)
      ? [
          {
            categoryId: p.category_id,
            category: p.category,
            brand,
            attribute,
            slug,
            published: p.published !== false,
            intro,
            seo_title: textPair(p.seo_title),
            h1: textPair(p.h1),
            seo_description: textPair(p.seo_description),
            hasProducts: p.has_products === true,
          },
        ]
      : [];
  });
}

function sameCategory(page: FilterPage | ResolvedFilterPage, categoryKey: string): boolean {
  return ("categoryId" in page && page.categoryId === categoryKey) || page.category === categoryKey;
}

/** A published brand page. Menus and the brand hub use this; an unpublished page stays out. */
export function findFilterPage(
  categoryKey: string,
  brand: string,
  pages: readonly (FilterPage | ResolvedFilterPage)[],
): (FilterPage | ResolvedFilterPage) | undefined {
  return pages.find(
    (p) => sameCategory(p, categoryKey) && p.brand === brand && p.published !== false,
  );
}

/** The landing page at this category and last segment, published or not. */
export function findLandingPage(
  categoryKey: string,
  slug: string,
  pages: readonly (FilterPage | ResolvedFilterPage)[],
): (FilterPage | ResolvedFilterPage) | undefined {
  return pages.find((p) => sameCategory(p, categoryKey) && filterPageSlug(p) === slug);
}

/** Most hops when a stored handle only survives as a redirect (issue 1042). */
const MAX_RESOLVE_HOPS = 5;

function ruleMap(
  redirects: ReadonlyMap<string, string> | readonly { from_path: string; to_path: string }[],
): Map<string, string> {
  if (Array.isArray(redirects)) {
    return new Map(
      (redirects as readonly { from_path: string; to_path: string }[]).map((row) => [
        row.from_path,
        row.to_path,
      ]),
    );
  }
  return new Map(redirects as ReadonlyMap<string, string>);
}

function followPath(start: string, rules: ReadonlyMap<string, string>): string {
  let at = start;
  const seen = new Set<string>([start]);
  for (let hop = 0; hop < MAX_RESOLVE_HOPS; hop++) {
    const next = rules.get(at);
    if (!next || seen.has(next)) break;
    seen.add(next);
    at = next;
  }
  return at;
}

/**
 * Bind each curated page to a category id. The file stores the handle. A category that still
 * has that handle wins (a reused handle belongs to the new occupant). Otherwise follow a redirect
 * whose path ends in the stored handle, or a brand landing `/{handle}/{brand}`, to the category
 * now at the target. Unresolved pages are left out: nothing public has that path.
 */
export function resolveFilterPages(
  pages: readonly FilterPage[],
  categories: readonly CategoryPathRef[],
  redirects: ReadonlyMap<string, string> | readonly { from_path: string; to_path: string }[] = [],
): ResolvedFilterPage[] {
  const byHandle = new Map<string, CategoryPathRef>();
  const byPath = new Map<string, CategoryPathRef>();
  for (const cat of categories) {
    if (!byHandle.has(cat.handle)) byHandle.set(cat.handle, cat);
    if (!byPath.has(cat.path)) byPath.set(cat.path, cat);
  }
  const rules = ruleMap(redirects);
  const out: ResolvedFilterPage[] = [];
  for (const page of pages) {
    const direct = byHandle.get(page.category);
    if (direct) {
      out.push({ ...page, categoryId: direct.id });
      continue;
    }
    const categorySources = [...rules.keys()]
      .filter((from) => from.split("/").filter(Boolean).at(-1) === page.category)
      .sort((a, b) => a.length - b.length);
    let resolved: CategoryPathRef | undefined;
    for (const from of categorySources) {
      const hit = byPath.get(followPath(from, rules));
      if (hit) {
        resolved = hit;
        break;
      }
    }
    const slug = filterPageSlug(page);
    if (!resolved && slug) {
      const brandSources = [...rules.keys()]
        .filter((from) => {
          const segs = from.split("/").filter(Boolean);
          return segs.length >= 2 && segs.at(-1) === slug && segs.at(-2) === page.category;
        })
        .sort((a, b) => a.length - b.length);
      for (const from of brandSources) {
        const segs = followPath(from, rules).split("/").filter(Boolean);
        if (segs.at(-1) !== slug) continue;
        const hit = byPath.get(`/${segs.slice(0, -1).join("/")}`);
        if (hit) {
          resolved = hit;
          break;
        }
      }
    }
    if (resolved) out.push({ ...page, categoryId: resolved.id });
  }
  return out;
}

/** Locale-free path of a landing page, from its category's path. */
export const filterPagePath = (categoryPath: string, brand: string) => `${categoryPath}/${brand}`;

/** The value in an attribute page's heading: its label in `locale`, the same as in the filters. */
export function filterPageValue(page: Pick<FilterPage, "attribute">, locale: Locale): string {
  const value = page.attribute?.value ?? "";
  const label = page.attribute?.value_label;
  const text = (locale === "bn" && label?.bn.trim()) || label?.en.trim();
  // No label: display case, as in the filters ("outdoor" -> "Outdoor"), never the raw value.
  return text && text !== value ? text : enumDisplay(value);
}
