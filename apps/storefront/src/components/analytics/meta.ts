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
  /** Relayed (or not wanted there) and past the once-check: only the pixel's copy still waits. */
  passed?: boolean;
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

function seenOnce(key: string): boolean {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(ONCE_KEY) ?? "[]");
    const seen = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    if (seen.includes(key)) return true;
    window.localStorage.setItem(ONCE_KEY, JSON.stringify([...seen, key].slice(-ONCE_MAX)));
  } catch {
    // Storage blocked: Meta itself drops a repeated event id within 48 hours.
  }
  return false;
}

/** The server copy (Conversions API) through the shop's own relay. Never throws, never waits. */
function relay(e: MetaEvent, path: string) {
  const body = relayBody(e, path);
  if (!body) return;
  const json = JSON.stringify(body);
  try {
    if (navigator.sendBeacon?.(RELAY, new Blob([json], { type: "application/json" }))) return;
  } catch {
    // Fall through to fetch.
  }
  try {
    void fetch(RELAY, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: json,
      keepalive: true,
    }).catch(() => {});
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

/** Once per path, and only when Meta's script runs: it reads the address as it sends. */
export function sendPageView() {
  const w = window as MetaWindow;
  const s = state(w);
  const { pathname } = window.location;
  if (!w.fbq?.callMethod || s.viewed === pathname || !maySend()) return;
  s.viewed = pathname;
  w.fbq("track", "PageView");
}

function wait(s: ReturnType<typeof state>, q: Queued) {
  // Only this page's events wait: earlier pages' are dropped (never sent after a later accept).
  s.queue = s.queue.filter((x) => x.path === q.path);
  if (s.queue.length < QUEUE_MAX) s.queue.push(q);
}

function send(w: MetaWindow, q: Queued) {
  if (!maySend()) return;
  const s = state(w);
  if (!q.passed) {
    if (q.once && seenOnce(q.once)) return;
    q.passed = true;
    // Not after Meta's script: a browser that blocks it is what the server copy is for.
    if (s.relay) relay(q.event, q.path);
  }
  if (w.fbq?.callMethod) {
    w.fbq("track", q.event.name, q.event.params, { eventID: q.event.eventId });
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
