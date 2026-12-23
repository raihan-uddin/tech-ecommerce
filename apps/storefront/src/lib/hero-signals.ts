import {
  dhakaDay,
  EVERYONE,
  HERO_SIGNALS_KEY,
  heroVisitor,
  parseHeroSignals,
  withVisit,
  type HeroVisitor,
} from "@technova/clients/hero-rules";
import { readConsent } from "./consent.ts";

// The visitor's hero signals (issue 139) in this browser: `tn_hero` in localStorage, so nothing is
// sent to the server and cached pages stay the same for everyone (ADR 0006). Written only for a
// visitor who accepted cookies, as `tn_recent`; removed when they have not (or change their mind).

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Record a page view (of `category` on a category page), or remove the signals without consent. */
export function recordHeroVisit(store: Store, now: number, category?: string): void {
  try {
    if (readConsent(store) !== "granted") {
      store.removeItem(HERO_SIGNALS_KEY);
      return;
    }
    const next = withVisit(
      parseHeroSignals(store.getItem(HERO_SIGNALS_KEY)),
      dhakaDay(now),
      category,
    );
    store.setItem(HERO_SIGNALS_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: nothing is recorded.
  }
}

/**
 * The visitor the hero rules see. Without consent (or storage) that is `EVERYONE` and nothing is
 * stored. `assign`: the page has an A/B pair, so a visitor without a half gets one now (50/50,
 * `random` below 0.5 = A) and keeps it.
 */
export function readHeroVisitor(
  store: Store,
  now: number,
  assign: boolean,
  random: () => number = Math.random,
): HeroVisitor {
  try {
    if (readConsent(store) !== "granted") return EVERYONE;
    const today = dhakaDay(now);
    const signals = parseHeroSignals(store.getItem(HERO_SIGNALS_KEY));
    let bucket = signals?.ab;
    if (assign && !bucket) {
      bucket = random() < 0.5 ? "a" : "b";
      store.setItem(HERO_SIGNALS_KEY, JSON.stringify({ ...withVisit(signals, today), ab: bucket }));
    }
    return heroVisitor(signals, today, bucket ?? "a");
  } catch {
    return EVERYONE;
  }
}

export function clearHeroSignals(store: Store | undefined): void {
  try {
    store?.removeItem(HERO_SIGNALS_KEY);
  } catch {
    // Storage blocked: there is nothing to remove.
  }
}
