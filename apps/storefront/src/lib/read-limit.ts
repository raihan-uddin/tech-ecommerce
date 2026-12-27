import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { actionAsyncStorage } from "next/dist/server/app-render/action-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";

// The time limit of the reads (GET) this server makes at the backend for a page (issue 1996).
// Node waits 300 s for an answer, so a backend that takes connections and never answers held each
// page for 5 to 15 minutes and more. After the limit the connection is closed and the read fails
// like one at a backend that is off: the last good answer, or "temporarily unavailable"
// (last-good.ts).
//
// Set below fetch, not with a signal: a fetch with a signal is never shared, so a page and its
// metadata would each ask for the same data.
//
// Not limited: writes, and the reads inside anything a shopper starts (a server action): "no
// answer" is not "failed" there.

/**
 * Do not lower it: a good answer took 10.4 s. That was the shop settings right after a start, while
 * the first visitor's home page and the whole catalogue were loading too; a page has no earlier
 * answer to fall back on then. Measured on 25 Dec 2026 with 1,227 products on a busy machine
 * (load 45 to 80), two runs, 2,998 reads, all answered. The slowest without that one:
 * - one page at a time: 6.0 s;
 * - all cached data dropped, 4 pages at once: 5.6 s;
 * - the same with 12 pages at once: 6.7 s.
 * A product page keeps its own 5 s (data/products.ts): slowest 1.6 s, not measured with 12 at once.
 */
export const READ_LIMIT_MS = 15_000;
/**
 * For the reads that are slow by nature: a page of 200 products (sitemaps, menus, feeds; slowest
 * 7.2 s, and it grows with the catalogue) and the invoice PDF (not measured).
 */
export const SLOW_READ_LIMIT_MS = 30_000;
/** While the backend hangs, so that a page with several reads does not wait for each. */
const HANGING_LIMIT_MS = 500;
/** While it hangs, how often one read with the full limit looks whether it answers again. */
const LOOK_MS = 1000;

interface State {
  /** Another limit for the reads made inside `withReadLimit`; null is Node's own. */
  own: AsyncLocalStorage<{ ms: number | null }>;
  /** Paths whose read ran into the limit, with no answer to anything since it began. */
  silent: Set<string>;
  answeredAt: number;
  /**
   * The same for an answer that began and then stopped (issue 2109): paths whose answer ran into
   * the limit, with no answer finished since the read began.
   */
  stalled: Set<string>;
  finishedAt: number;
}

/** On globalThis: the bundles are separate, the process is one. */
const state: State = ((globalThis as { __tnReadLimit?: State }).__tnReadLimit ??= {
  own: new AsyncLocalStorage(),
  silent: new Set(),
  answeredAt: 0,
  stalled: new Set(),
  finishedAt: 0,
});

/** One slow read is not a backend that hangs; any answer ends it (for `stalled`: a whole one). */
const hanging = () => state.silent.size > 1 || state.stalled.size > 1;

/** Runs `fn` with this limit for its reads, whatever the state of the backend; null: Node's own. */
export const withReadLimit = <T>(ms: number | null, fn: () => T): T => state.own.run({ ms }, fn);

/** In a server action, but not in the page that is rendered with its answer. */
function inAction(): boolean {
  const action = actionAsyncStorage.getStore();
  if (!action?.isAction || action.isAppRoute) return false;
  const work = workUnitAsyncStorage.getStore();
  return work?.type !== "request" || work.phase === "action";
}

type Handler = Record<
  "onResponseStart" | "onResponseEnd" | "onResponseError",
  (...args: unknown[]) => unknown
>;
type Dispatch = (
  options: {
    method: string;
    origin: string | URL;
    path: string;
    headersTimeout?: number;
    bodyTimeout?: number;
  },
  handler: Handler,
) => boolean;

/** Node's fetch sends everything through the dispatcher under this name (undici 8). */
const DISPATCHER = Symbol.for("undici.globalDispatcher.2");

/**
 * Once per process, before the first read (instrumentation-node.ts). `look` is a cheap read at the
 * backend: while it hangs, the timer asks it, so the short limit ends without a visitor.
 */
export function startReadLimit(
  backendUrl: string,
  look: () => Promise<unknown>,
  limits = { normal: READ_LIMIT_MS, hanging: HANGING_LIMIT_MS },
): void {
  const { origin } = new URL(backendUrl);
  new Headers(); // Node loads its fetch, and with it the dispatcher, at the first use
  const dispatcher = (globalThis as Record<symbol, { dispatch: Dispatch } | undefined>)[DISPATCHER];
  if (!dispatcher) {
    console.error("read limit: Node's fetch has changed, reads at the backend have no time limit");
    return;
  }
  const dispatch = dispatcher.dispatch.bind(dispatcher) as Dispatch;
  dispatcher.dispatch = (options, handler) => {
    if (String(options.origin) !== origin) return dispatch(options, handler);
    const { onResponseStart, onResponseEnd, onResponseError } = handler;
    handler.onResponseStart = function (...args) {
      state.answeredAt = performance.now();
      state.silent.clear();
      return onResponseStart.apply(this, args);
    };
    handler.onResponseEnd = function (...args) {
      state.finishedAt = performance.now();
      state.stalled.clear();
      return onResponseEnd.apply(this, args);
    };
    if (options.method !== "GET") return dispatch(options, handler);
    const own = state.own.getStore();
    const ms = own ? own.ms : inAction() ? null : hanging() ? limits.hanging : limits.normal;
    if (ms === null) return dispatch(options, handler);
    const began = performance.now();
    handler.onResponseError = function (...args) {
      const code = (args[1] as { code?: string } | undefined)?.code;
      if (code === "UND_ERR_HEADERS_TIMEOUT" && ms >= limits.normal && state.answeredAt < began) {
        state.silent.add(options.path);
        if (state.silent.size === 2) console.error("backend hangs: no read is answered");
      }
      // The answer began and then stopped: the same, counted by finished answers.
      if (code === "UND_ERR_BODY_TIMEOUT" && ms >= limits.normal && state.finishedAt < began) {
        state.stalled.add(options.path);
        if (state.stalled.size === 2) console.error("backend hangs: no answer is finished");
      }
      return onResponseError.apply(this, args);
    };
    return dispatch({ ...options, headersTimeout: ms, bodyTimeout: ms }, handler);
  };
  let looking = false;
  setInterval(() => {
    if (looking || !hanging()) return;
    looking = true;
    void withReadLimit(limits.normal, look)
      .catch(() => {})
      .finally(() => (looking = false));
  }, LOOK_MS).unref();
}
