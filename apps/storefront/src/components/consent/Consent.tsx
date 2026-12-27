"use client";

import { Button, cx } from "@technova/ui";
import { usePathname } from "next/navigation";
import Script from "next/script";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  clearHeroSignals,
  CONSENT_ACCEPTED,
  CONSENT_REJECTED,
  CONSENT_EVENT,
  CONSENT_KEY,
  CONSENT_OPEN_EVENT,
  gtagQueue,
  isTagFreePath,
  pauseGaOnPrivatePages,
  readConsent,
  shouldLoadGa,
  writeConsent,
  type ConsentChoice,
} from "../../lib/consent.ts";
import { aiReferralSource } from "../../lib/ai-referral.ts";
import { clearPixelCookies } from "../analytics/meta.ts";
import { flushTracked } from "../analytics/track.ts";
import { TrackAuth } from "../analytics/TrackAuth.tsx";
import { WebVitals } from "../analytics/WebVitals.tsx";
import { forgetMarketing } from "../../lib/meta-pixel.ts";
import { WholeEnd } from "../shell/WholeEnd.tsx";
import { clearRecentCookie } from "../../lib/recently-viewed.ts";
import { siteBrowser as site } from "../../lib/site-browser.ts";

type GtagWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  /** The Meta Pixel's, where it runs. */
  fbq?: unknown;
};

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

function subscribe(onChange: () => void) {
  window.addEventListener(CONSENT_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CONSENT_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

// Server render and hydration: "unknown". The cached HTML is the same for everyone (ADR 0006): it
// holds the banner (so it paints with the page, not after hydration: issue 1098) but never a tag.
// ConsentPrepaint hides that copy before the first paint when a choice is already saved.
const useChoice = () =>
  useSyncExternalStore(
    subscribe,
    () => readConsent(storage()),
    () => "unknown" as const,
  );

const noSubscribe = () => () => {};
const useHost = () =>
  useSyncExternalStore(
    noSubscribe,
    () => window.location.host,
    () => null,
  );

/**
 * gtag.js with Consent Mode v2, queued once, for every visitor (owner decision, 14 Dec 2026):
 * cookieless until the visitor accepts; Accept or Reject later only switches analytics cookies.
 */
function GoogleAnalytics({ id, choice }: { id: string; choice: ConsentChoice | null }) {
  // The choice at setup goes into the queue; later changes are consent updates.
  const setupChoice = useRef(choice);
  useEffect(() => {
    const w = window as GtagWindow;
    if (w.gtag) {
      flushTracked();
      return;
    }
    pauseGaOnPrivatePages(window, id);
    const dataLayer = (w.dataLayer ??= []);
    // gtag.js only reads `arguments` objects from the queue, not arrays.
    w.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      dataLayer.push(arguments);
    };
    const ai = aiReferralSource(document.referrer, window.location.search, window.location.host);
    for (const command of gtagQueue(id, setupChoice.current, ai)) w.gtag(...command);
    // Ecommerce events this page fired before gtag was set up (issue 552).
    flushTracked();
  }, [id]);
  useEffect(() => {
    if (choice === setupChoice.current) return;
    setupChoice.current = choice;
    (window as GtagWindow).gtag?.(
      "consent",
      "update",
      choice === "granted" ? CONSENT_ACCEPTED : CONSENT_REJECTED,
    );
  }, [choice]);
  return (
    <>
      <Script
        id="ga4"
        src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`}
        // Every visitor gets the tag now (Consent Mode for all): after the page has loaded and
        // the browser is idle, so it never competes with the first paint or the first tap. Events
        // wait in dataLayer (and track.ts's queue) until it runs.
        strategy="lazyOnload"
      />
      <WebVitals />
    </>
  );
}

export interface ConsentLabels {
  label: string;
  text: string;
  /** Phones: one short line (issue 1098). */
  textShort: string;
  privacy: string;
  accept: string;
  reject: string;
}

/**
 * Cookie banner + GA4 (#269, #549). Shown only when the store has a GA4 id (admin Integrations)
 * and the visitor has not chosen yet, or reopened it from the footer. Non-modal, above the bottom
 * navigation and the product page's sticky bar on phones. Without consent no tag loads.
 */
export function Consent({
  measurementId,
  marketing = false,
  privacyHref,
  labels,
}: {
  measurementId: string | null;
  /** The shop also runs the Meta Pixel (issue 558): the banner shows without a GA4 id too. */
  marketing?: boolean;
  /** Absent while the shop has no privacy page to open (issue 1981). */
  privacyHref?: string | undefined;
  labels: ConsentLabels;
}) {
  const choice = useChoice();
  const host = useHost();
  const [reopened, setReopened] = useState(false);

  useEffect(() => {
    const open = () => setReopened(true);
    window.addEventListener(CONSENT_OPEN_EVENT, open);
    return () => window.removeEventListener(CONSENT_OPEN_EVENT, open);
  }, []);

  const pathname = usePathname();
  const tagFree = isTagFreePath(pathname);
  useEffect(() => {
    // Reached from inside the site while tags run: load the page again, without them. The page
    // opened after it then starts them afresh and they know nothing of this address.
    const w = window as GtagWindow;
    if (tagFree && (w.gtag || w.fbq)) window.location.reload();
  }, [tagFree]);
  if (!measurementId && !marketing) return null;
  // No banner and no tag on a page with a private address.
  if (tagFree) return null;

  const decide = (next: ConsentChoice) => {
    writeConsent(storage(), next);
    // GoogleAnalytics turns the choice into a consent update (Reject: cookieless again).
    if (next === "denied") {
      document.cookie = clearRecentCookie(window.location.protocol === "https:");
      // The hero rules' signals (issue 139) go with it.
      clearHeroSignals(storage());
      // Also an Accept of Meta from when the shop had a pixel; if it has one now, MetaPixel saves
      // this Reject for it.
      forgetMarketing(storage());
      clearPixelCookies();
    }
    setReopened(false);
    window.dispatchEvent(new Event(CONSENT_EVENT));
  };

  const current = choice === "unknown" ? null : choice;
  // "unknown" (server HTML and hydration) renders the banner; CSS hides it before the first paint
  // when a choice is saved (ConsentPrepaint), and React drops it once the choice is read.
  const pending = choice === "unknown";
  const open = pending || choice === null || reopened;

  return (
    <>
      <TrackAuth />
      {shouldLoadGa(measurementId, host, site.domains) ? (
        <GoogleAnalytics id={measurementId} choice={current} />
      ) : null}
      {open ? (
        <section
          aria-label={labels.label}
          data-consent-banner
          data-whole
          data-consent-pending={pending ? "" : undefined}
          className={cx(
            "fixed inset-x-0 bottom-16 z-50 pb-2 md:bottom-0 lg:pb-4",
            // Product page on phones: above its sticky buy bar (72 px plus the home indicator),
            // which replaces the bottom navigation there.
            "max-md:[body:has([data-sticky-cta])_&]:bottom-[calc(--spacing(18)+env(safe-area-inset-bottom))]",
            // Tablet and desktop: above the product page's sticky buy bar (h-18) while it shows.
            "md:[body:has([data-sticky-buy])_&]:bottom-18",
            // Tablets, out-of-stock product: above its always-on bar (S-07 252:16522), which is
            // 86 px: 1 border + 12 + the 49 px outlined button + 24.
            "md:max-lg:[body:has([data-sticky-oos])_&]:bottom-21.5",
            // Listings: above the docked compare tray (issue 152) at its tallest: phones 80 +
            // 192, tablets 24 + 172, desktop 24 + 96.
            "max-md:[body:has([data-compare-tray])_&]:bottom-70",
            "md:max-lg:[body:has([data-compare-tray])_&]:bottom-50",
            "lg:[body:has([data-compare-tray])_&]:bottom-30",
          )}
        >
          {/* Same box as the page content, so the card lines up with it at every width (issue 870). */}
          <div className="mx-auto max-w-page px-gutter">
            <div className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-4 shadow-overlay md:flex-row md:items-center md:gap-6">
              {/* Phones get the short text and the link on its own line, so the banner is never the
                  largest text block of the first screen (the LCP element, issue 1098). Both texts
                  are in the HTML and CSS picks one: the cached page stays the same for everyone. */}
              <p className="flex-1 text-body text-fg-secondary">
                <span className="max-md:hidden">{labels.text} </span>
                <span className="md:hidden">{labels.textShort}</span>
                {privacyHref ? (
                  <a
                    href={privacyHref}
                    className="font-medium text-brand-primary-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-md:block max-md:w-fit"
                  >
                    {labels.privacy}
                  </a>
                ) : null}
              </p>
              <div className="flex shrink-0 gap-2.5">
                <Button variant="secondary" className="flex-1" onClick={() => decide("denied")}>
                  {labels.reject}
                </Button>
                <Button variant="primary" className="flex-1" onClick={() => decide("granted")}>
                  {labels.accept}
                </Button>
              </div>
            </div>
          </div>
          <WholeEnd />
        </section>
      ) : null}
    </>
  );
}

/**
 * Runs while the HTML is parsed, before the first paint: marks `<html data-consent>` when the
 * visitor has already chosen, so the server-rendered banner stays hidden (globals.css). Static
 * text, so cached HTML stays identical for everyone (ADR 0006). Put it before <Consent>.
 */
export function ConsentPrepaint() {
  return (
    <script
      dangerouslySetInnerHTML={{
        __html: `try{var c=localStorage.getItem(${JSON.stringify(CONSENT_KEY)});if(c==="granted"||c==="denied")document.documentElement.setAttribute("data-consent","")}catch(e){}`,
      }}
    />
  );
}

/** Footer link that reopens the banner (change or withdraw consent). */
export function CookieSettingsButton({ label, className }: { label: string; className?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => window.dispatchEvent(new Event(CONSENT_OPEN_EVENT))}
    >
      {label}
    </button>
  );
}
