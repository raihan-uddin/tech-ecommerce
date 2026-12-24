import "server-only";
import { unstable_cache } from "next/cache";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { MedusaUnavailableError } from "../unavailable.ts";

// The last good answer of every shared Store API read, for while the backend is away (issue 1940).
//
// A price or settings change drops the cached reads and pages at once (`expire: 0`, ADR 0006). With
// the backend away at the next visit nothing can be read again, and Next has no old page to fall
// back on: every visitor got a 500 until it was back. Here the page is rendered from what each read
// answered last. Only shared answers come through here (tagged reads), never a shopper's.

/** Answers kept, least recently used out first. A page's own reads (product, reviews) come and go. */
const MAX_ANSWERS = 500;
/** A page rendered from a kept answer is rendered again after this long. */
const RETRY_SECONDS = 10;

/** On globalThis: the pages' bundles are separate, the process is one. */
const kept = ((globalThis as { __tnLastGood?: Map<string, unknown> }).__tnLastGood ??= new Map());

/** Tests only. */
export const forgetLastGood = () => kept.clear();

function keep(key: string, answer: unknown) {
  kept.delete(key);
  kept.set(key, answer);
  if (kept.size > MAX_ANSWERS) kept.delete(kept.keys().next().value!);
}

/** Next shortens a cached page's life to that of its shortest-lived read: this one. */
const retrySoon = unstable_cache(async () => true, ["last-good-retry"], {
  revalidate: RETRY_SECONDS,
});

/**
 * `read`'s answer, or the one it gave last when the backend is unavailable now. Never inside
 * another data-cache entry: that entry would keep the old answer as a new one for its whole life.
 * Wrap such an entry itself.
 */
export async function lastGood<T>(key: string, read: () => Promise<T>): Promise<T> {
  const scope = workUnitAsyncStorage.getStore()?.type;
  if (scope === "unstable-cache") return read();
  try {
    const answer = await read();
    keep(key, answer);
    return answer;
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError) || !kept.has(key)) throw err;
    console.error(`${err.message}: the last good answer is used`);
    if (scope?.startsWith("prerender")) await retrySoon();
    const answer = kept.get(key) as T;
    keep(key, answer);
    // A copy, as a cached read gives: a caller may change its own.
    return structuredClone(answer);
  }
}
