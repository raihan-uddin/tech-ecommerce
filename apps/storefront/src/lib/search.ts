import "server-only";
import { applyListing, type ListingState } from "./catalog/listing.ts";
import { toCardProduct } from "./catalog/products.ts";
import { searchProductsByText } from "./data/products.ts";

// Search for the /search page (#163). ADR 0007 / modules-and-apis §2: search reads Meilisearch
// from here with the search key once the index from #161 exists. Until then it uses Medusa's core
// `q` match and sorts and pages in the app, like the category listing (backend agreed, 3 Dec).

/** Matches loaded per query for in-app sorting (search pages show 20 at a time). */
const MAX_MATCHES = 200;
/** Longest query sent to the backend. */
export const MAX_QUERY = 100;

/** The trimmed query from `?q=`, or "" (no search yet). */
export function parseQuery(raw: string | string[] | undefined): string {
  const q = Array.isArray(raw) ? raw[0] : raw;
  return (q ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
}

export async function searchProducts(q: string, state: ListingState) {
  const products = await searchProductsByText(q, MAX_MATCHES);
  return applyListing(products.map(toCardProduct), state);
}
