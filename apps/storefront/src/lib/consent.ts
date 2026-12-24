import { isPrivatePage } from "@technova/clients/private-paths";
import { isProductionHost } from "./hosts.ts";

// Cookie consent and GA4 (#549, #269). Pure helpers shared by the banner (components/consent) and
// the tests. The choice lives in the visitor's browser only (localStorage), so cached HTML stays
// identical for everyone (ADR 0006); without a choice nothing but the banner runs.

export type ConsentChoice = "granted" | "denied";

export const CONSENT_KEY = "tn_consent";
/** Fired on window when the choice changes (same tab) or the footer asks to reopen the banner. */
export const CONSENT_EVENT = "tn:consent";
export const CONSENT_OPEN_EVENT = "tn:consent-open";

/** Same pattern as the backend's `ga4` connector (catalog.ts). */
export const GA4_ID = /^G-[A-Z0-9]{4,20}$/;

type Store = Pick<Storage, "getItem" | "setItem">;

/**
 * The dynamic hero rules' signals (issue 139, lib/hero-signals.ts): kept only after Accept, so
 * Reject removes them, as it expires `tn_recent`. Here, not in hero-signals, so the banner does
 * not pull the rules into every page.
 */
export const HERO_SIGNALS_KEY = "tn_hero";
export function clearHeroSignals(store: Pick<Storage, "removeItem"> | undefined): void {
  try {
    store?.removeItem(HERO_SIGNALS_KEY);
  } catch {
    // Storage blocked: there is nothing to remove.
  }
}

/** The saved choice, or null (none yet, or storage blocked: then the banner shows again). */
export function readConsent(store: Store | undefined): ConsentChoice | null {
  try {
    const v = store?.getItem(CONSENT_KEY);
    return v === "granted" || v === "denied" ? v : null;
  } catch {
    return null;
  }
}

export function writeConsent(store: Store | undefined, choice: ConsentChoice): void {
  try {
    store?.setItem(CONSENT_KEY, choice);
  } catch {
    // Private mode or blocked storage: the choice holds for this page view only.
  }
}

/**
 * GA4 loads with a valid id on a production domain, for every visitor (owner decision, 14 Dec
 * 2026: Consent Mode for all). Until the visitor accepts it runs cookieless (analytics storage
 * denied, see gtagQueue). Staging, previews and localhost never load tags (same rule as
 * robots.txt and X-Robots-Tag).
 */
export function shouldLoadGa(
  id: string | null | undefined,
  host: string | null | undefined,
  domains: readonly string[],
): id is string {
  return !!id && GA4_ID.test(id) && isProductionHost(host, domains);
}

/** Pages that never get the banner or a tag: their address is private (the shared list). */
export const isTagFreePath = isPrivatePage;

type TagWindow = Pick<Window, "history" | "location" | "addEventListener">;

/**
 * gtag.js records page changes inside the site by itself, so it is switched off (Google's
 * `ga-disable-<id>` flag) before the address becomes a private page's. It stays off until the
 * next page load: this document has seen the private address and would send it as the referrer of
 * its next page view. Call it before gtag.js loads: then this runs ahead of its listeners.
 */
export function pauseGaOnPrivatePages(w: TagWindow, id: string): void {
  const flags = w as unknown as Record<string, unknown>;
  const next = (url?: string | URL | null) => {
    const { pathname } = new URL(url ?? w.location.href, w.location.href);
    if (isTagFreePath(pathname)) flags[`ga-disable-${id}`] = true;
  };
  for (const method of ["pushState", "replaceState"] as const) {
    const original = w.history[method];
    w.history[method] = function (state, unused, url) {
      next(url);
      original.call(this, state, unused, url);
    };
  }
  w.addEventListener("popstate", () => next());
}

/**
 * Consent Mode v2: everything denied by default, so without Accept GA4 sends cookieless pings
 * only; accepting grants analytics storage, never the ads signals.
 */
export const CONSENT_DEFAULT = {
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
  analytics_storage: "denied",
} as const;

export const CONSENT_ACCEPTED = { analytics_storage: "granted" } as const;
export const CONSENT_REJECTED = { analytics_storage: "denied" } as const;

/**
 * The gtag commands queued before gtag.js loads. Route changes in the App Router are client-side
 * history changes, which GA4 records as page views itself (enhanced measurement, on by default:
 * "Page changes based on browser history events"); no manual page_view, so none is counted twice.
 */
export function gtagQueue(
  id: string,
  choice: ConsentChoice | null,
  aiSource?: string | null,
): unknown[][] {
  return [
    ["consent", "default", CONSENT_DEFAULT],
    // Only an earlier Accept turns analytics cookies on; no choice or Reject stays cookieless.
    ...(choice === "granted" ? [["consent", "update", CONSENT_ACCEPTED]] : []),
    ["js", new Date()],
    // A visit from an AI answer engine (#561, lib/ai-referral.ts): `ai_source` rides on every
    // event of this page load, and one `ai_referral` event marks the landing.
    ...(aiSource ? [["set", { ai_source: aiSource }]] : []),
    ["config", id],
    ...(aiSource ? [["event", "ai_referral", { ai_source: aiSource }]] : []),
  ];
}
