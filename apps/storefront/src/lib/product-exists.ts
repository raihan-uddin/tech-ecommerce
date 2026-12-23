import { serverEnv } from "./env.ts";

// Whether the backend has a product with this handle, for the proxy (issue 1482): a one-segment
// path that is neither a category nor a product in the list in memory is a 404, unless the product
// is newer than that list. The catch-all page asks the same question (`getProduct`, uncached) when
// it renders such a path; here the proxy asks it first, so that a miss is served as the 404 page
// (server-rendered HTML) and the page is not rendered at all. One request per unknown path, as
// before. A module of its own, without the catalogue's data imports (as lib/top-categories.ts).

const TIMEOUT_MS = 2000;

/** true or false as the backend answers; null when it cannot (the page then decides). */
export async function productExists(handle: string): Promise<boolean | null> {
  const env = serverEnv();
  try {
    const url = new URL(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/products`);
    url.searchParams.set("handle", handle);
    url.searchParams.set("fields", "id");
    url.searchParams.set("limit", "1");
    const res = await fetch(url, {
      headers: env.MEDUSA_PUBLISHABLE_KEY
        ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
        : {},
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const list = ((await res.json()) as { products?: unknown } | null)?.products;
    return Array.isArray(list) ? list.length > 0 : null;
  } catch {
    return null;
  }
}
