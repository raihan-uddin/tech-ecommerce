import "server-only";
import { unstable_cache } from "next/cache";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { READ_LIMIT_MS, withReadLimit } from "../read-limit.ts";
import { tags } from "./tags.ts";
import { isMedusaUnavailable } from "../unavailable.ts";

// The last good answer of every shared Store API read, for while the backend is away (issue 1940).
//
// A price or settings change drops the cached reads and pages at once (`expire: 0`, ADR 0006). With
// the backend away at the next visit nothing can be read again, and Next has no old page to fall
// back on: every visitor got a 500 until it was back. Here the page is rendered from what each read
// answered last. Only shared answers come through here (tagged reads), never a shopper's.
//
// A cached page made while a read failed carries the tag `kept`. Its short life alone is not enough:
// Next serves an expired page once more, to the first visitor after hours or days too. So once a
// failed read answers again (checked by a timer, backend-return.ts) the tag is dropped, once.

/** Answers kept, least recently used out first. A page's own reads (product, reviews) come and go. */
const MAX_ANSWERS = 500;
/** An answer older than this is not shown any more. */
const MAX_AGE_MS = 24 * 60 * 60_000;
/** A page rendered while a read failed is rendered again after this long. */
const RETRY_SECONDS = 10;
/** Failed reads asked again at once, each time the timer looks. */
const PROBES = 5;

interface State {
  kept: Map<string, { answer: unknown; at: number }>;
  /** Reads that failed since the last return, and how to ask each again. */
  failed: Map<string, () => Promise<unknown>>;
  /** The start of this outage: one log line, not one for every read. */
  since?: number | undefined;
  /** One of them answered: these pages are to be rendered again. */
  back?: State["failed"] | undefined;
  checking?: boolean;
}

/** On globalThis: the pages' bundles are separate, the process is one. */
const state: State = ((globalThis as { __tnLastGood?: State }).__tnLastGood ??= {
  kept: new Map(),
  failed: new Map(),
});

/** Tests only. */
export function forgetLastGood() {
  state.kept.clear();
  state.failed.clear();
  state.since = state.back = undefined;
}

function put<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_ANSWERS) map.delete(map.keys().next().value!);
}

/** Next gives a cached page the shortest life and all the tags of its reads: this one's too. */
const retrySoon = unstable_cache(async () => true, ["last-good-retry"], {
  revalidate: RETRY_SECONDS,
  tags: [tags.kept],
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
    put(state.kept, key, { answer, at: Date.now() });
    return answer;
  } catch (err) {
    if (!isMedusaUnavailable(err)) throw err;
    if (err.retry) {
      put(state.failed, key, err.retry);
      if (!state.since) {
        state.since = Date.now();
        console.error(`backend away: ${err.message}. Pages use the last good answers meanwhile`);
      }
      // Without an old answer too: a page that does without this read (no phone number, no brands)
      // must not stay for its normal life either.
      if (scope?.startsWith("prerender")) await retrySoon();
    }
    const last = state.kept.get(key);
    if (!last || Date.now() - last.at > MAX_AGE_MS) throw err;
    put(state.kept, key, last);
    // A copy, as a cached read gives: a caller may change its own.
    return structuredClone(last.answer) as T;
  }
}

/**
 * For the timer: asks a few of the failed reads again, and calls `drop` (the tag `kept`) once when
 * one answers. All of them count as back then: one that still fails joins again when a page needs
 * it. `drop` waits for the next look, so pages being rendered from old answers are stored by then.
 */
export async function checkReturn(drop: () => Promise<void>): Promise<void> {
  if (state.checking || !state.failed.size) return;
  state.checking = true;
  try {
    if (state.back) {
      await drop();
      // Not one that failed again since: a page made from its old answer may not be stored yet.
      for (const [key, retry] of state.back) {
        if (state.failed.get(key) === retry) state.failed.delete(key);
      }
      if (state.since) {
        const seconds = Math.round((Date.now() - state.since) / 1000);
        console.log(`backend back after ${seconds} s: pages made meanwhile are rendered again`);
      }
      state.since = state.back = undefined;
      return;
    }
    // Taken before asking: a read that fails meanwhile is watched on, its page is not stored yet.
    const asked = new Map(state.failed);
    const answered = await Promise.all(
      [...state.failed].slice(0, PROBES).map(async ([key, retry]) => {
        put(state.failed, key, retry); // to the end: others get their turn
        try {
          await withReadLimit(READ_LIMIT_MS, retry);
          return true;
        } catch (err) {
          return !isMedusaUnavailable(err);
        }
      }),
    );
    if (answered.includes(true)) state.back = asked;
  } finally {
    state.checking = false;
  }
}
