import { serverEnv } from "./env.ts";

// The handles of the top-level categories, for the proxy (lib/query-route.ts, issue 1274): their
// one-segment paths are listings, every other one-segment path is a product page or a 404. Kept a
// minute in memory, like the redirect list (lib/redirects.ts). If the backend cannot answer, the
// last list stays; with none, a category is served by the cached product twin, which still renders
// it (a filter change then reloads the listing instead of keeping the sidebar state).

const TTL_MS = 60_000;
const TIMEOUT_MS = 2000;
const NONE: ReadonlySet<string> = new Set();

let cached: { at: number; handles: ReadonlySet<string> } | undefined;
let loading: Promise<void> | undefined;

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
    cached = { at: Date.now(), handles: topCategoryHandles(await res.json()) };
  } catch (err) {
    console.error("top categories: could not load the list", err);
    cached = { at: Date.now(), handles: cached?.handles ?? NONE };
  }
}

/** The current handles. Only the very first request waits for the backend (at most 2 s). */
export async function getTopCategoryHandles(): Promise<ReadonlySet<string>> {
  if (!cached || Date.now() - cached.at >= TTL_MS) {
    loading ??= load().finally(() => {
      loading = undefined;
    });
    if (!cached) await loading;
  }
  return cached?.handles ?? NONE;
}
