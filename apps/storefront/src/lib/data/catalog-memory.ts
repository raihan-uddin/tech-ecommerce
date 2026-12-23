import { resetProductHandles, setProductHandles } from "../product-handles.ts";
import type { SitemapProduct } from "../sitemap.ts";
import { listProductsForSitemap } from "./products.ts";
import { SAFETY_REVALIDATE_SECONDS } from "./store.ts";

// The whole catalogue's slim list (`walkProductsForSitemap`: every product's handle, categories,
// brand, photo) for the mega menu, home, All Brands, brand pages and the sign-in panel, kept in
// memory and loaded outside any request (issue 1455).
//
// Why not the data cache alone: the walk reads the catalogue in pages of 200 (seconds on a real
// shop). An ISR render (product pages, unknown-handle 404s, home) never serves a stale
// unstable_cache entry: Next waits for the fresh one (`willConsumerServerCache`), and each request
// runs its own walk. So after every `listing`/`catalog` revalidation and every 10-minute expiry,
// the first product page or 404 waited for the walk (live: 4-9 s; local, 1,000 products: 3.5 s).
//
// Here the walk runs on a timer started by instrumentation-node.ts (outside every request, so its
// uncached fetches never make a page dynamic), when the list is missing, marked stale by
// api/revalidate, or older than the safety net. A render only reads memory; until the first load
// is done it waits for that load, and with no list at all (backend down at start) it falls back
// to the cached read. Counts on a cached page can lag a catalogue change until that page is
// rendered again (its own tags or the 10-minute safety net), as with the stale catalog tag.

const TTL_MS = SAFETY_REVALIDATE_SECONDS * 1000;
/** After a failed load, while there is no list yet. */
const RETRY_MS = 30_000;
const TICK_MS = 5_000;
/** A load that hangs never blocks the next one (nor the first render waiting for it). */
const LOAD_TIMEOUT_MS = 60_000;
/**
 * With no list this long after start, one error line (issue 1484): until it loads, product pages
 * are rendered per request (lib/query-route.ts) and the mega menu has no counts.
 */
export const MISSING_WARN_MS = 5 * 60_000;

interface State {
  products?: SitemapProduct[];
  /** When the last load ended (loaded or failed). */
  at?: number;
  loading?: Promise<void>;
  stale?: boolean;
  timer?: ReturnType<typeof setInterval>;
  /** When the timer started, and whether the "still no list" line was logged. */
  started?: number;
  warned?: boolean;
}

// On globalThis: instrumentation, the layout and the revalidate route are separate bundles in one
// process (as lib/top-categories.ts).
const store = ((globalThis as { __tnCatalogMemory?: State }).__tnCatalogMemory ??= {});

/**
 * Loads the list unless a load is running. A failed or timed-out load keeps the previous list, and
 * so does an empty one while the previous list has products (an empty catalogue is a backend
 * hiccup far more often than a real change).
 */
export function refreshCatalogMemory(load: () => Promise<SitemapProduct[]>): Promise<void> {
  if (store.loading) return store.loading;
  // Cleared when the load starts: a change marked during the load is loaded next time.
  store.stale = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timed out after ${LOAD_TIMEOUT_MS} ms`)),
      LOAD_TIMEOUT_MS,
    );
  });
  store.loading = Promise.race([load(), timeout])
    .then((products) => {
      if (!products.length && store.products?.length) {
        console.error(
          "menu catalogue: the backend returned no products; keeping the previous list",
        );
        return;
      }
      store.products = products;
      setProductHandles(products.map((p) => p.handle));
    })
    .catch((err: unknown) => {
      console.error("menu catalogue: could not load the product list", err);
    })
    .finally(() => {
      clearTimeout(timer);
      store.at = Date.now();
      store.loading = undefined;
    });
  return store.loading;
}

/** Whether the timer should load now. */
export function catalogMemoryDue(now = Date.now()): boolean {
  if (store.loading) return false;
  if (store.stale || store.at === undefined) return true;
  return now - store.at >= (store.products ? TTL_MS : RETRY_MS);
}

/** Started once per process (instrumentation-node.ts): the first load at once, then every tick. */
export function startCatalogMemory(load: () => Promise<SitemapProduct[]>): void {
  if (store.timer) return;
  store.started = Date.now();
  const tick = () => {
    if (catalogMemoryDue()) void refreshCatalogMemory(load);
    if (!store.products && !store.warned && Date.now() - store.started! >= MISSING_WARN_MS) {
      store.warned = true;
      console.error(
        `menu catalogue: still no product list ${MISSING_WARN_MS / 60_000} min after start; ` +
          "product pages are rendered per request until it loads",
      );
    }
  };
  store.timer = setInterval(tick, TICK_MS);
  store.timer.unref();
  tick();
}

/** api/revalidate, on a `listing` or `catalog` revalidation: reload soon, serve the old list meanwhile. */
export function markCatalogMemoryStale(): void {
  store.stale = true;
}

/** The list in memory (waiting for the first load if it is running), or null when there is none. */
export async function memoryProducts(): Promise<SitemapProduct[] | null> {
  if (!store.products && store.loading) await store.loading;
  return store.products ?? null;
}

/** For pages: the list in memory, else the cached walk (no list loaded, e.g. backend down at start). */
export async function catalogProducts(): Promise<SitemapProduct[]> {
  return (await memoryProducts()) ?? listProductsForSitemap();
}

/**
 * The list in memory, or null when there is none within `ms`: for the shell's mega menu in a
 * per-request render, on every 404 (issue 1482). Right after a deploy the first load can take 20 s
 * or more on a cold backend; every render waited for it, so a fresh 404 took 20 s. Never the
 * walk fallback of catalogProducts(): with the backend down or slow, every 404 (bots included)
 * would start a whole-catalogue walk of its own.
 */
export async function memoryProductsWithin(ms: number): Promise<SitemapProduct[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([memoryProducts(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Tests only. */
export function resetCatalogMemory(): void {
  if (store.timer) clearInterval(store.timer);
  for (const key of Object.keys(store) as (keyof State)[]) delete store[key];
  resetProductHandles();
}
