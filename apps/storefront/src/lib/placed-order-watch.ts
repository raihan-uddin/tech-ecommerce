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

export function watchPlacedOrder(deps: {
  /** "ready" once the order can be read. May fail: that is "waiting". */
  ask: () => Promise<PlacedState>;
  /** Loads the page again, now that it will show the order. */
  ready: () => void;
  hidden: () => boolean;
  /** 0 to 1: spreads the tries, so tabs opened in the same outage do not all ask at once. */
  random?: () => number;
}): PlacedOrderWatch {
  const random = deps.random ?? Math.random;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  let stopped = false;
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
      } catch {
        // No connection or no answer: the order is still waited for.
      }
      asking = null;
      if (state === "ready") {
        stop();
        deps.ready();
      }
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
