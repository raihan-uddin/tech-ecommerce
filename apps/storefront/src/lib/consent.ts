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
 * GA4 loads only with a valid id, after the visitor accepted, and only on a production domain:
 * staging, previews and localhost never load tags (same rule as robots.txt and X-Robots-Tag).
 */
export function shouldLoadGa(
  id: string | null | undefined,
  choice: ConsentChoice | null,
  host: string | null | undefined,
  domains: readonly string[],
): id is string {
  return !!id && GA4_ID.test(id) && choice === "granted" && isProductionHost(host, domains);
}

/**
 * Pages that never get the banner or a tag: the password reset page carries a secret token in its
 * URL (#736 security review L3), so no third-party script may run there. Any locale prefix.
 */
export function isTagFreePath(pathname: string | null | undefined): boolean {
  return /^(?:\/[a-z]{2})?\/account\/reset-password\/?$/.test(pathname ?? "");
}

/** Consent Mode v2: everything denied by default; accepting grants analytics storage only. */
export const CONSENT_DEFAULT = {
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
  analytics_storage: "denied",
} as const;

export const CONSENT_ACCEPTED = { analytics_storage: "granted" } as const;

/**
 * The gtag commands queued before gtag.js loads. Route changes in the App Router are client-side
 * history changes, which GA4 records as page views itself (enhanced measurement, on by default:
 * "Page changes based on browser history events"); no manual page_view, so none is counted twice.
 */
export function gtagQueue(id: string, aiSource?: string | null): unknown[][] {
  return [
    ["consent", "default", CONSENT_DEFAULT],
    ["consent", "update", CONSENT_ACCEPTED],
    ["js", new Date()],
    // A visit from an AI answer engine (#561, lib/ai-referral.ts): `ai_source` rides on every
    // event of this page load, and one `ai_referral` event marks the landing.
    ...(aiSource ? [["set", { ai_source: aiSource }]] : []),
    ["config", id],
    ...(aiSource ? [["event", "ai_referral", { ai_source: aiSource }]] : []),
  ];
}
