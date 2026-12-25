"use client";

// Sends the shop's events to the Meta Pixel (issue 558). track.ts calls trackMeta for every GA4
// event; lib/meta-pixel.ts turns the ones Meta has a standard event for into that event. Nothing
// is sent, and nothing is stored, until meta-loader.ts has started the pixel, which it does only
// for a visitor who accepted a banner that named Meta, on a production domain, with a pixel id
// saved in admin.
//
// Like track.ts, an event fired before the pixel is started (a page's first effects run before
// the layout's, or the visitor has not answered yet) waits in memory for that same page only. Its
// copy for the pixel also waits here until Meta's script runs; the relay does not wait for that.

import {
  isPixelAddress,
  marketingGranted,
  metaEvent,
  relayBody,
  type MetaEvent,
} from "../../lib/meta-pixel.ts";

export type Fbq = ((...args: unknown[]) => void) & {
  /** Set by Meta's script: from then on a call is sent, not queued. */
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: unknown;
  loaded: boolean;
  version: string;
  disablePushState: boolean;
};

interface Queued {
  event: MetaEvent;
  once?: string | undefined;
  path: string;
  /** The relay has its copy (or was tried): only the pixel's still waits. */
  relayed?: boolean;
  /** This very event is the one saved under its `once` key: its other copy may still go. */
  marked?: boolean;
}

type MetaWindow = Window & {
  fbq?: Fbq;
  /** `viewed`: the path whose page view was sent last. */
  __tnFb?: { ready: boolean; relay: boolean; queue: Queued[]; viewed?: string | undefined };
};

const QUEUE_MAX = 20;
const ONCE_KEY = "tn_fb_once";
const ONCE_MAX = 50;
const RELAY = "/api/meta/events";

const state = (w: MetaWindow) => (w.__tnFb ??= { ready: false, relay: false, queue: [] });

const newId = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

function onceKeys(): string[] {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(ONCE_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    // Storage blocked: Meta itself drops a repeated event id within 48 hours.
    return [];
  }
}

const seenOnce = (key: string) => onceKeys().includes(key);

function markOnce(key: string) {
  try {
    window.localStorage.setItem(ONCE_KEY, JSON.stringify([...onceKeys(), key].slice(-ONCE_MAX)));
  } catch {
    // Storage blocked, as above.
  }
}

/**
 * The server copy (Conversions API) through the shop's own relay. Never throws, never waits.
 * `taken` is called when the browser has it to deliver (a beacon, which outlives the page) or the
 * relay has answered.
 */
function relay(e: MetaEvent, path: string, taken: () => void) {
  const body = relayBody(e, path);
  if (!body) return;
  const json = JSON.stringify(body);
  try {
    if (navigator.sendBeacon?.(RELAY, new Blob([json], { type: "application/json" }))) {
      taken();
      return;
    }
  } catch {
    // Fall through to fetch.
  }
  try {
    void fetch(RELAY, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: json,
      keepalive: true,
    }).then(
      (res) => {
        if (res.ok) taken();
      },
      () => {},
    );
  } catch {
    // Best effort.
  }
}

/**
 * Asked again right before every send, whatever stopMeta was told (a Reject in another tab may
 * not have arrived yet).
 */
function maySend(): boolean {
  try {
    return (
      marketingGranted(window.localStorage) &&
      isPixelAddress(window.location.href, document.referrer)
    );
  } catch {
    return false;
  }
}

/**
 * Once per path, and only when Meta's script runs: it reads the address as it sends.
 * `trackSingle`, because the script drops every `track` PageView after the first of a page load.
 */
export function sendPageView(pixelId: string) {
  const w = window as MetaWindow;
  const s = state(w);
  const { pathname } = window.location;
  if (!w.fbq?.callMethod || s.viewed === pathname || !maySend()) return;
  s.viewed = pathname;
  w.fbq("trackSingle", pixelId, "PageView");
}

function wait(s: ReturnType<typeof state>, q: Queued) {
  // Only this page's events wait: earlier pages' are dropped (never sent after a later accept).
  s.queue = s.queue.filter((x) => x.path === q.path);
  if (s.queue.length < QUEUE_MAX) s.queue.push(q);
}

function send(w: MetaWindow, q: Queued) {
  if (!maySend()) return;
  const s = state(w);
  if (q.once && !q.marked && seenOnce(q.once)) return;
  // Marked only once a copy is on its way. Until then a closed page leaves the event unsent, and
  // the next visit sends it; a copy sent twice after all carries the same event id.
  const taken = () => {
    if (q.once && !q.marked) markOnce(q.once);
    q.marked = true;
  };
  // Not after Meta's script: a browser that blocks it is what the server copy is for.
  if (s.relay && !q.relayed) {
    q.relayed = true;
    relay(q.event, q.path, taken);
  }
  if (w.fbq?.callMethod) {
    w.fbq("track", q.event.name, q.event.params, { eventID: q.event.eventId });
    taken();
  } else wait(s, q);
}

/**
 * The Meta copy of a GA4 event: sent now if the pixel runs, else kept for this page until it
 * does. `once`: at most once in this browser under that key (a purchase per order).
 */
export function trackMeta(gaName: string, gaParams: Record<string, unknown>, once?: string) {
  if (typeof window === "undefined") return;
  const event = metaEvent(gaName, gaParams, newId);
  if (!event) return;
  const w = window as MetaWindow;
  const s = state(w);
  const q: Queued = { event, once, path: window.location.pathname };
  if (s.ready) send(w, q);
  else wait(s, q);
}

/** Called by meta-loader.ts while the pixel may run: sends what this page queued. */
export function startMeta(relayOn: boolean) {
  const w = window as MetaWindow;
  const s = state(w);
  s.ready = true;
  s.relay = relayOn;
  const queue = s.queue;
  s.queue = [];
  for (const q of queue) if (q.path === window.location.pathname) send(w, q);
}

/** Called by meta-loader.ts when the pixel must not run (any more): nothing waits or is sent. */
export function stopMeta() {
  const s = state(window as MetaWindow);
  s.ready = false;
  s.viewed = undefined;
  s.queue = [];
}

/** Expires the pixel's own cookies on this host and its parent domains. */
export function clearPixelCookies() {
  const labels = window.location.hostname.split(".");
  const domains = labels.map((_, i) => labels.slice(i).join(".")).filter((d) => d.includes("."));
  for (const name of ["_fbp", "_fbc"]) {
    document.cookie = `${name}=; Path=/; Max-Age=0`;
    for (const d of domains) document.cookie = `${name}=; Path=/; Domain=.${d}; Max-Age=0`;
  }
}
