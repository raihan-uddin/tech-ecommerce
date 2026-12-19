"use client";

import { useReportWebVitals } from "next/web-vitals";
import { siteBrowser as site } from "../../lib/site-browser.ts";
import { localeOf, pageTypeOf, vitalEvent, type VitalMetric } from "../../lib/web-vitals.ts";

type GtagWindow = Window & { gtag?: (...args: unknown[]) => void };

// A module-level function: Next registers the observers again when the callback changes.
function report(metric: VitalMetric) {
  const gtag = (window as GtagWindow).gtag;
  if (!gtag) return;
  const mark = document.querySelector("[data-page-type]")?.getAttribute("data-page-type");
  const params = vitalEvent(metric, {
    page_type: pageTypeOf(window.location.pathname, mark),
    locale: localeOf(document.documentElement.lang),
    client: site.id,
  });
  if (params) gtag("event", "web_vitals", params);
}

/**
 * Sends LCP, INP, CLS, FCP and TTFB to GA4 as `web_vitals` events (issue 555), with the page
 * type, locale and client. Rendered with gtag.js, which loads in Consent Mode for every visitor
 * on the production host (owner, 14 Dec): cookieless pings until Accept, so consent is applied by
 * gtag itself. Uses the gtag.js already there (no new host, no CSP change) and Next's built-in
 * web-vitals. Every page view reports (no sampling: one shop's traffic is far below GA4's limits).
 */
export function WebVitals() {
  useReportWebVitals(report);
  return null;
}
