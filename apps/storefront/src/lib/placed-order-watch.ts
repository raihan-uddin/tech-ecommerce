// The confirmation page while the placed order cannot be read (issue 2109): asks whether it can
// be read now, and only then lets the page load again. Never a page load on a guess: one that
// fails (the phone is offline, a 502) would replace "you do not need to order again" with an
// error page. Plain functions, so the timing is tested without a browser.

export type PlacedState = "waiting" | "ready";

/** The wait before each try; the last one repeats. */
export const WATCH_DELAYS_MS = [5000, 10_000, 20_000, 30_000];
/** After this many tries only the button asks: an open tab does not ask for ever. */
export const WATCH_TRIES = 60;

export interface PlacedOrderWatch {
  /** Asks now (the button, and a tab that is looked at again). One question at a time. */
  askNow: () => Promise<PlacedState>;
  /** The tab was hidden or is shown again. */
  visibility: () => void;
  stop: () => void;
}

const RELOADED = "tn-placed-reloaded";

/**
 * The page load for a tab older than the shop: once per tab, so a page that still cannot ask
 * after it does not load for ever. Without storage nothing could stop that, so then not at all.
 */
export function reloadPlacedOnce(
  storage: () => Pick<Storage, "getItem" | "setItem">,
  reload: () => void,
): void {
  try {
    const kept = storage();
    if (kept.getItem(RELOADED)) return;
    kept.setItem(RELOADED, "1");
  } catch {
    return;
  }
  reload();
}

export function watchPlacedOrder(deps: {
  /** "ready" once the order can be read. May fail: that is "waiting". */
  ask: () => Promise<PlacedState>;
  /** Loads the page again, now that it will show the order. */
  ready: () => void;
  hidden: () => boolean;
  /** True for a failure that asking again never cures: the tab is older than the shop. */
  outdated?: (err: unknown) => boolean;
  /** Loads the whole page again, for an outdated tab. Called at most once. */
  reload?: () => void;
  /** 0 to 1: spreads the tries, so tabs opened in the same outage do not all ask at once. */
  random?: () => number;
}): PlacedOrderWatch {
  const random = deps.random ?? Math.random;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  let stopped = false;
  let reloaded = false;
  let asking: Promise<PlacedState> | null = null;

  const stop = () => {
    stopped = true;
    clearTimeout(timer);
  };
  const askNow = () =>
    (asking ??= (async () => {
      let state: PlacedState = "waiting";
      try {
        state = await deps.ask();
      } catch (err) {
        // No connection or no answer: the order is still waited for.
        if (!reloaded && deps.outdated?.(err)) {
          reloaded = true;
          deps.reload?.();
        }
      }
      asking = null;
      // Not stopped here: if this load runs into the limit again, the page still waits and is
      // asked for again. The page that shows the order removes the watcher.
      if (state === "ready" && !stopped) deps.ready();
      return state;
    })());
  const plan = () => {
    clearTimeout(timer);
    if (stopped || deps.hidden() || tries >= WATCH_TRIES) return;
    const wait = WATCH_DELAYS_MS[Math.min(tries, WATCH_DELAYS_MS.length - 1)]!;
    timer = setTimeout(
      () => {
        tries++;
        void askNow().then(plan);
      },
      wait * (0.85 + 0.3 * random()),
    );
  };
  plan();
  return {
    askNow,
    stop,
    // Hidden: nothing is asked. Shown again: asked at once, then on as before.
    visibility: () => {
      clearTimeout(timer);
      if (!stopped && !deps.hidden()) void askNow().then(plan);
    },
  };
}
