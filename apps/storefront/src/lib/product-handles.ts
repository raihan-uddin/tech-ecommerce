// The handles of every product in the in-memory catalogue list (lib/data/catalog-memory.ts), for
// the proxy (issue 1482): only a known product's `/{handle}` goes to the cached product twin. Any
// other one-segment path stays on the per-request catch-all, so a 404 never becomes an ISR entry
// (Next caches a notFound() render of an ISR route like a page; bots probing random paths filled
// the disk). A product newer than the list renders per request until the list reloads.
//
// A module of its own, without the catalogue's data imports, so the proxy bundle stays small. On
// globalThis: the instrumentation timer that loads the list and the proxy are separate bundles in
// one process (as lib/top-categories.ts).

import { isProductHandle } from "./query-route.ts";

const store = ((globalThis as { __tnProductHandles?: State }).__tnProductHandles ??= {});
interface State {
  handles?: ReadonlySet<string>;
}

/** Called with each successfully loaded catalogue list. */
export function setProductHandles(handles: Iterable<string>): void {
  store.handles = new Set(handles);
}

/** The known product handles, or null before the first list has loaded. */
export function productHandles(): ReadonlySet<string> | null {
  return store.handles ?? null;
}

/**
 * Whether a one-segment path is worth a product lookup (issue 1484): a handle's shape, a handle the
 * list has, or anything while there is no list (a staff-typed or Unicode handle must not 404 during
 * a cold start). Once the list is loaded, scanner paths (`/wp-login.php`) never reach the backend.
 */
export function mayBeProductHandle(segment: string): boolean {
  return isProductHandle(segment) || !store.handles || store.handles.has(segment);
}

/** Tests only. */
export function resetProductHandles(): void {
  delete store.handles;
}
