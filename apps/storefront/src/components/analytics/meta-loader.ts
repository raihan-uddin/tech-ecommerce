"use client";

// Starts, pauses and stops the Meta Pixel (issue 558); MetaPixel.tsx mounts it. No React state: the
// decision is made from the live address and the saved consent, at once, each time one changes.
//
// Meta's script reads `location.href` when it sends an event, not when the event is made, and what
// `fbq` queued before the script arrived is sent when it does. So the shop's events never wait in
// `fbq`: they wait in meta.ts, and go to `fbq` only once the script runs, on a clean address. Before
// that `fbq` holds only the setup, with the consent revoked first.

import { CONSENT_EVENT, CONSENT_OPEN_EVENT, readConsent } from "../../lib/consent.ts";
import {
  marketingGranted,
  PIXEL_SCRIPT,
  readMarketing,
  shouldLoadPixel,
  writeMarketing,
} from "../../lib/meta-pixel.ts";
import { clearPixelCookies, sendPageView, startMeta, stopMeta, type Fbq } from "./meta.ts";

export interface PixelConfig {
  pixelId: string;
  serverEvents: boolean;
  domains: readonly string[];
}

type LoaderWindow = Window & {
  fbq?: Fbq;
  _fbq?: Fbq;
  __tnFbLoad?: { revoked: boolean; script: boolean; listening: boolean; config?: PixelConfig };
};

const win = () => window as LoaderWindow;
const loader = () => (win().__tnFbLoad ??= { revoked: true, script: false, listening: false });

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

/** Meta's base code: `fbq` queues calls until fbevents.js takes over (`callMethod`). */
function fbqStub(w: LoaderWindow): Fbq {
  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue.push(args);
  } as Fbq;
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = "2.0";
  // No page view of its own on client-side navigation: its address could hold a phone number.
  fbq.disablePushState = true;
  fbq.queue = [];
  w.fbq = fbq;
  w._fbq ??= fbq;
  return fbq;
}

const mayRun = ({ pixelId, domains }: PixelConfig) =>
  shouldLoadPixel(
    pixelId,
    window.location.href,
    document.referrer,
    domains,
    marketingGranted(storage()),
  );

/**
 * Adds fbevents.js after the page has loaded and the browser is idle, so it never competes with
 * the first paint; only if the pixel may still run by then.
 */
function addScript() {
  const add = () => {
    const l = loader();
    if (l.script || !l.config || !mayRun(l.config)) return;
    l.script = true;
    const el = document.createElement("script");
    el.id = "meta-pixel";
    el.async = true;
    el.src = PIXEL_SCRIPT;
    el.onload = applyPixel;
    document.head.appendChild(el);
  };
  const whenIdle = () => (window.requestIdleCallback ?? window.setTimeout)(add);
  if (document.readyState === "complete") whenIdle();
  else window.addEventListener("load", whenIdle, { once: true });
}

/**
 * Brings the pixel in line with the page's address and the visitor's answer as they are now. Never
 * throws: it runs inside the router's history calls, and analytics must not break a navigation.
 */
export function applyPixel() {
  try {
    apply();
  } catch {
    // Nothing of Meta on this page then.
  }
}

function apply() {
  const w = win();
  const l = loader();
  if (!l.config || !mayRun(l.config)) {
    stopMeta();
    if (w.fbq && !l.revoked) {
      w.fbq("consent", "revoke");
      l.revoked = true;
    }
    const denied = readConsent(storage()) === "denied" || readMarketing(storage()) === "denied";
    if (denied) clearPixelCookies();
    return;
  }
  const { pixelId, serverEvents } = l.config;
  if (!w.fbq) {
    const fbq = fbqStub(w);
    fbq("consent", "revoke");
    fbq("set", "autoConfig", false, pixelId);
    fbq("init", pixelId);
  }
  if (!l.script) addScript();
  if (w.fbq!.callMethod && l.revoked) {
    w.fbq!("consent", "grant");
    l.revoked = false;
  }
  sendPageView(pixelId);
  startMeta(serverEvents);
}

/**
 * Every way the address changes without a load: the router and the shop's own replaceState calls
 * (the builder's `?p=`), which React's hooks do not all report, and back, forward and hash links.
 */
function watchAddress() {
  for (const name of ["pushState", "replaceState"] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (...args: Parameters<History["pushState"]>) => {
      original(...args);
      applyPixel();
    };
  }
  window.addEventListener("popstate", applyPixel);
  window.addEventListener("hashchange", applyPixel);
  window.addEventListener("storage", applyPixel);
}

/** Runs the pixel for this shop until the returned function is called (MetaPixel unmounts). */
export function mountPixel(config: PixelConfig): () => void {
  const l = loader();
  l.config = config;
  if (!l.listening) {
    l.listening = true;
    watchAddress();
  }
  // The banner's Accept or Reject. MetaPixel is on the page only while the banner names Meta, so
  // that answer is the answer about Meta too.
  const decided = () => {
    const choice = readConsent(storage());
    if (choice) writeMarketing(storage(), choice);
    applyPixel();
  };
  window.addEventListener(CONSENT_EVENT, decided);
  // A visitor who accepted before the banner named Meta is asked again (once: the answer is
  // saved for both). An earlier Reject stands for Meta as well.
  if (readConsent(storage()) === "granted" && readMarketing(storage()) === null) {
    window.dispatchEvent(new Event(CONSENT_OPEN_EVENT));
  }
  applyPixel();
  return () => {
    window.removeEventListener(CONSENT_EVENT, decided);
    delete l.config;
    applyPixel();
  };
}
