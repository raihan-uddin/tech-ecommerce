"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";
import { useEffect, useSyncExternalStore } from "react";
import { CONSENT_EVENT, CONSENT_OPEN_EVENT, readConsent } from "../../lib/consent.ts";
import {
  PIXEL_SCRIPT,
  readMarketing,
  shouldLoadPixel,
  writeMarketing,
} from "../../lib/meta-pixel.ts";
import { siteBrowser as site } from "../../lib/site-browser.ts";
import { sendPageView, startMeta, stopMeta } from "./meta.ts";

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: unknown;
  loaded: boolean;
  version: string;
  disablePushState: boolean;
};
type FbWindow = Window & { fbq?: Fbq; _fbq?: Fbq; __tnFbRevoked?: boolean };

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

function subscribe(onChange: () => void) {
  // The banner's Accept or Reject (same tab). This component is rendered only while the banner
  // names Meta, so that answer is the answer about Meta too.
  const decided = () => {
    const choice = readConsent(storage());
    if (choice) writeMarketing(storage(), choice);
    onChange();
  };
  window.addEventListener(CONSENT_EVENT, decided);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CONSENT_EVENT, decided);
    window.removeEventListener("storage", onChange);
  };
}

const noSubscribe = () => () => {};

/** Meta's base code: `fbq` queues calls until fbevents.js (loaded below) takes over. */
function fbqStub(w: FbWindow): Fbq {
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

/** Expires the pixel's own cookies on this host and its parent domains. */
function clearPixelCookies() {
  const labels = window.location.hostname.split(".");
  const domains = labels.map((_, i) => labels.slice(i).join(".")).filter((d) => d.includes("."));
  for (const name of ["_fbp", "_fbc"]) {
    document.cookie = `${name}=; Path=/; Max-Age=0`;
    for (const d of domains) document.cookie = `${name}=; Path=/; Domain=.${d}; Max-Age=0`;
  }
}

/**
 * The Meta Pixel (issue 558), rendered by the layouts only when the shop saved a pixel id. The
 * server HTML holds nothing of it (cached pages stay the same for everyone, ADR 0006): the script
 * is added in the browser, and only after the visitor accepted a banner that named Meta, on a
 * production domain, on a page whose address and referrer say nothing about the shopper
 * (isPixelAddress: not search, checkout, account, tracking or shared packages). Reject (or Cookie settings →
 * Reject later) pauses the pixel and removes its cookies.
 *
 * Page views: one `PageView` per path, sent here; the pixel's own history listener is off, as it
 * would report every address. `autoConfig` is off too, so the pixel reads no buttons, forms or page metadata: only
 * the events the shop sends (components/analytics/meta.ts) go out.
 */
export function MetaPixel({ pixelId, serverEvents }: { pixelId: string; serverEvents: boolean }) {
  const marketing = useSyncExternalStore(
    subscribe,
    () => readMarketing(storage()),
    () => null,
  );
  // Read again on every render; a navigation renders this through usePathname.
  const href = useSyncExternalStore(
    noSubscribe,
    () => window.location.href,
    () => null,
  );
  const pathname = usePathname();

  // A visitor who accepted before the banner named Meta is asked again (once: the answer is
  // saved for both). An earlier Reject stands for Meta as well.
  useEffect(() => {
    if (readConsent(storage()) === "granted" && readMarketing(storage()) === null) {
      window.dispatchEvent(new Event(CONSENT_OPEN_EVENT));
    }
  }, []);

  const on = shouldLoadPixel(
    pixelId,
    href,
    typeof document === "undefined" ? "" : document.referrer,
    site.domains,
    marketing,
  );
  useEffect(() => {
    const w = window as FbWindow;
    if (!on) {
      stopMeta();
      if (w.fbq && !w.__tnFbRevoked) {
        w.fbq("consent", "revoke");
        w.__tnFbRevoked = true;
      }
      return;
    }
    if (!w.fbq) {
      const fbq = fbqStub(w);
      fbq("set", "autoConfig", false, pixelId);
      fbq("init", pixelId);
    } else if (w.__tnFbRevoked) {
      w.fbq("consent", "grant");
      w.__tnFbRevoked = false;
    }
    sendPageView();
    startMeta(serverEvents);
  }, [on, pathname, pixelId, serverEvents]);

  useEffect(() => {
    if (marketing === "denied") clearPixelCookies();
  }, [marketing]);

  return on ? <Script id="meta-pixel" src={PIXEL_SCRIPT} strategy="lazyOnload" /> : null;
}
