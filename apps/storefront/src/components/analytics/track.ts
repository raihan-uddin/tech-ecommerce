"use client";

// Sends GA4 events (issue 552) through gtag.js, which components/consent/Consent.tsx loads only
// after the visitor accepted cookies, on a production domain. Without it nothing is sent.
//
// An event fired before gtag is set up (a page's first effects run before the layout's) waits in
// a short queue for that same page; GoogleAnalytics flushes it right after its setup, so the
// landing page's view_item is not lost. The queue never outlives the page it was made on, so an
// event from before the visitor accepted on another page is never sent later.

type GtagWindow = Window & {
  gtag?: (...args: unknown[]) => void;
  __tnGaReady?: boolean;
  __tnGaQueue?: Queued[];
};

interface Queued {
  name: string;
  params: Record<string, unknown>;
  once?: string | undefined;
  path: string;
}

const QUEUE_MAX = 20;
const ONCE_KEY = "tn_ga_once";
const ONCE_MAX = 50;

function readOnce(): string[] {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(ONCE_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function send(w: GtagWindow, e: Queued) {
  if (e.once) {
    const seen = readOnce();
    if (seen.includes(e.once)) return;
    try {
      window.localStorage.setItem(ONCE_KEY, JSON.stringify([...seen, e.once].slice(-ONCE_MAX)));
    } catch {
      // Storage blocked: GA4 itself still drops a repeated purchase transaction_id.
    }
  }
  w.gtag!("event", e.name, e.params);
}

/**
 * Send one GA4 event now if GA4 runs, or keep it for this page until it does. `once`: a key the
 * event is sent under at most once in this browser (a purchase per order, even after a reload).
 */
export function track(name: string, params: Record<string, unknown>, once?: string) {
  if (typeof window === "undefined") return;
  const w = window as GtagWindow;
  const e: Queued = { name, params, once, path: window.location.pathname };
  if (w.__tnGaReady && w.gtag) {
    send(w, e);
    return;
  }
  // Only this page's events wait: earlier pages' are dropped (never sent after a later accept).
  const queue = (w.__tnGaQueue = (w.__tnGaQueue ?? []).filter((q) => q.path === e.path));
  if (queue.length < QUEUE_MAX) queue.push(e);
}

/** Called by GoogleAnalytics once gtag is set up: sends what this page queued. */
export function flushTracked() {
  const w = window as GtagWindow;
  if (!w.gtag) return;
  w.__tnGaReady = true;
  const queue = w.__tnGaQueue ?? [];
  w.__tnGaQueue = [];
  for (const e of queue) if (e.path === window.location.pathname) send(w, e);
}

/** A reject: stop sending and forget what is queued. */
export function stopTracking() {
  const w = window as GtagWindow;
  w.__tnGaReady = false;
  w.__tnGaQueue = [];
}
