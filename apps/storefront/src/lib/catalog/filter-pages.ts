// Indexable filter landing pages (technical-seo-spec §5; issues 311 and 704). Every filter URL is
// `noindex,follow` except the curated list in clients/<id>/filter-pages.json: one category + one
// brand each, with a clean URL `/{category path}/{brand}` (e.g. /cctv-camera/dahua), a unique
// intro, a self canonical and a sitemap entry. The list is read at build (next.config.ts
// TN_FILTER_PAGES), like the info pages; an admin screen replaces the file later (issue 311).

export interface FilterPage {
  /** Category handle (top level or sub-category). */
  category: string;
  /** Brand handle; also the last URL segment. */
  brand: string;
  /** Unique text shown under the heading, per locale. */
  intro: { en: string; bn: string };
}

const HANDLE = /^[a-z0-9][a-z0-9-]{0,79}$/;

/** The file's content, checked: a wrong entry fails the build instead of making a broken page. */
export function parseFilterPages(raw: unknown, source: string): FilterPage[] {
  if (!Array.isArray(raw)) throw new Error(`${source}: expected a list`);
  const seen = new Set<string>();
  return raw.map((item, i) => {
    const p = item as Partial<FilterPage> | null;
    const where = `${source}[${i}]`;
    if (!p || typeof p.category !== "string" || !HANDLE.test(p.category)) {
      throw new Error(`${where}: "category" must be a category handle`);
    }
    if (typeof p.brand !== "string" || !HANDLE.test(p.brand)) {
      throw new Error(`${where}: "brand" must be a brand handle`);
    }
    const en = p.intro?.en;
    const bn = p.intro?.bn;
    if (typeof en !== "string" || !en.trim() || typeof bn !== "string" || !bn.trim()) {
      throw new Error(`${where}: "intro" needs text in en and bn`);
    }
    const key = `${p.category}/${p.brand}`;
    if (seen.has(key)) throw new Error(`${where}: ${key} is listed twice`);
    seen.add(key);
    return { category: p.category, brand: p.brand, intro: { en: en.trim(), bn: bn.trim() } };
  });
}

export const filterPages: readonly FilterPage[] = JSON.parse(
  process.env.TN_FILTER_PAGES ?? "[]",
) as FilterPage[];

export function findFilterPage(
  category: string,
  brand: string,
  pages: readonly FilterPage[] = filterPages,
): FilterPage | undefined {
  return pages.find((p) => p.category === category && p.brand === brand);
}

/** Locale-free path of a landing page, from its category's path. */
export const filterPagePath = (categoryPath: string, brand: string) => `${categoryPath}/${brand}`;
