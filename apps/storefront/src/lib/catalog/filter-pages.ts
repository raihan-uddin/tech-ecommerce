// Indexable filter landing pages (technical-seo-spec §5; issues 311, 704, 859). Every filter URL
// is `noindex,follow` except the list staff keep in admin (Categories, "Brand pages for Google"):
// one category + one brand each, with a clean URL `/{category path}/{brand}` (e.g.
// /cctv-camera/dahua), a unique intro, a self canonical and a sitemap entry. The list is read
// from `GET /store/filter-pages` (lib/data/filter-pages.ts).

export interface FilterPage {
  /** Category handle (top level or sub-category). Kept as written; lookup uses the category id. */
  category: string;
  /** Brand handle; also the last URL segment. */
  brand: string;
  /** Unique text shown under the heading, per locale. */
  intro: { en: string; bn: string };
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
export function toFilterPages(raw: unknown): ResolvedFilterPage[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const p = (item ?? {}) as Record<string, unknown>;
    const intro = (p.intro ?? {}) as Record<string, unknown>;
    return typeof p.category_id === "string" &&
      typeof p.category === "string" &&
      typeof p.brand === "string" &&
      typeof intro.en === "string" &&
      typeof intro.bn === "string"
      ? [
          {
            categoryId: p.category_id,
            category: p.category,
            brand: p.brand,
            intro: { en: intro.en, bn: intro.bn },
          },
        ]
      : [];
  });
}

export function findFilterPage(
  categoryKey: string,
  brand: string,
  pages: readonly (FilterPage | ResolvedFilterPage)[],
): (FilterPage | ResolvedFilterPage) | undefined {
  return (
    pages.find((p) => "categoryId" in p && p.categoryId === categoryKey && p.brand === brand) ??
    pages.find((p) => p.category === categoryKey && p.brand === brand)
  );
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
    if (!resolved) {
      const brandSources = [...rules.keys()]
        .filter((from) => {
          const segs = from.split("/").filter(Boolean);
          return segs.length >= 2 && segs.at(-1) === page.brand && segs.at(-2) === page.category;
        })
        .sort((a, b) => a.length - b.length);
      for (const from of brandSources) {
        const segs = followPath(from, rules).split("/").filter(Boolean);
        if (segs.at(-1) !== page.brand) continue;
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
