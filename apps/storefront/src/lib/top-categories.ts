import { serverEnv } from "./env.ts";
import { waitAtMost } from "./wait-at-most.ts";

// The handles of the top-level categories, for the proxy (lib/query-route.ts, issue 1274): their
// one-segment paths are listings, every other one-segment path is a product page or a 404. Kept a
// minute in memory, like the redirect list (lib/redirects.ts). If the backend cannot answer, the
// last list stays; with none, a category whose handle is also a product's is served by the cached
// product twin (only known products go there, issue 1482), which still renders the category (a
// filter change then reloads the listing instead of keeping the sidebar state).
// A request never waits more than WAIT_MS for the list (issue 1306): on a slow backend it goes on
// with the list in memory while the load finishes in the background.

const TTL_MS = 60_000;
const TIMEOUT_MS = 2000;
const WAIT_MS = 300;
const NONE: ReadonlySet<string> = new Set();

// On globalThis: the proxy and the route handlers are separate bundles in one process, and the
// revalidate route must be able to drop the proxy's copy (`forgetTopCategories`).
const store = ((globalThis as { __tnTopCategories?: State }).__tnTopCategories ??= {});
interface State {
  cached?: { at: number; handles: ReadonlySet<string> };
  loading?: Promise<void>;
  forgotten?: boolean;
}

/** The top-level handles from a Store API category list. */
export function topCategoryHandles(feed: unknown): ReadonlySet<string> {
  const list = (feed as { product_categories?: unknown } | null)?.product_categories;
  if (!Array.isArray(list)) return NONE;
  return new Set(
    list.flatMap((c: { handle?: unknown; parent_category_id?: unknown }) =>
      typeof c?.handle === "string" && !c.parent_category_id ? [c.handle] : [],
    ),
  );
}

async function load(): Promise<void> {
  const env = serverEnv();
  try {
    const url = new URL(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/product-categories`);
    url.searchParams.set("fields", "handle,parent_category_id");
    url.searchParams.set("limit", "500");
    const res = await fetch(url, {
      headers: env.MEDUSA_PUBLISHABLE_KEY
        ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
        : {},
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    store.cached = { at: Date.now(), handles: topCategoryHandles(await res.json()) };
  } catch (err) {
    console.error("top categories: could not load the list", err);
    store.cached = { at: Date.now(), handles: store.cached?.handles ?? NONE };
  }
}

/** The current handles. Only the very first request waits for the backend (at most WAIT_MS). */
export async function getTopCategoryHandles(): Promise<ReadonlySet<string>> {
  const { cached } = store;
  if (!cached || store.forgotten || Date.now() - cached.at >= TTL_MS) {
    const wait = !cached || store.forgotten;
    store.forgotten = false;
    store.loading ??= load().finally(() => {
      store.loading = undefined;
    });
    if (wait) await waitAtMost(store.loading, WAIT_MS);
  }
  return store.cached?.handles ?? NONE;
}

/**
 * Drops the list after a `listing` or `catalog` revalidation (api/revalidate): the next request
 * waits (at most WAIT_MS) for a fresh one, so a new top-level category is not sent to the product
 * twin.
 */
export function forgetTopCategories(): void {
  store.forgotten = true;
}
