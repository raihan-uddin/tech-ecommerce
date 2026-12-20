// The slugs of the published guides, authors and showroom, for the proxy (issue 1484): only a known
// `/guides/{slug}`, `/author/{slug}`, `/stores/{slug}` or guide listing page goes to its cached
// (ISR) route; any other one goes to its per-request twin (`app/[locale]/%5Fq`), so a made-up slug
// never becomes an ISR entry (as product handles, lib/product-handles.ts, issue 1482).
//
// Set by the reads the pages already make (lib/data/cms.ts `guideCatalogue`, lib/showrooms-page.ts),
// so they follow the same cache tags (`cms:posts`, `settings`): the layout reads the guides on every
// render. Until a list is set, every such path is rendered per request; a page newer than the list
// renders per request, and that render sets the fresh list. No network call here.
//
// A module of its own, without the CMS's imports, so the proxy bundle stays small. On globalThis:
// the pages and the proxy are separate bundles in one process.

/** The guide listings: how many pages each filter has ("all" or a guide type), only those with any. */
export interface KnownGuides {
  guides: ReadonlySet<string>;
  authors: ReadonlySet<string>;
  pages: ReadonlyMap<string, number>;
}

const store = ((globalThis as { __tnKnownSlugs?: State }).__tnKnownSlugs ??= {});
interface State {
  guides?: KnownGuides;
  stores?: ReadonlySet<string>;
}

export function setKnownGuides(known: KnownGuides): void {
  store.guides = known;
}

/** The published guides, or null before the first successful read. */
export function knownGuides(): KnownGuides | null {
  return store.guides ?? null;
}

export function setKnownStores(slugs: Iterable<string>): void {
  store.stores = new Set(slugs);
}

/** The showroom slugs, or null before business settings were first read. */
export function knownStores(): ReadonlySet<string> | null {
  return store.stores ?? null;
}

/** Tests only. */
export function resetKnownSlugs(): void {
  delete store.guides;
  delete store.stores;
}
