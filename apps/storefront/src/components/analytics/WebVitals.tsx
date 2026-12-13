"use client";

import { useReportWebVitals } from "next/web-vitals";
import { pageTypeOf, vitalEvent, type VitalMetric } from "../../lib/web-vitals.ts";

type GtagWindow = Window & { gtag?: (...args: unknown[]) => void };

// A module-level function: Next registers the observers again when the callback changes.
function report(metric: VitalMetric) {
  const gtag = (window as GtagWindow).gtag;
  if (!gtag) return;
  const mark = document.querySelector("[data-page-type]")?.getAttribute("data-page-type");
  const params = vitalEvent(metric, pageTypeOf(window.location.pathname, mark));
  if (params) gtag("event", "web_vitals", params);
}

/**
 * Sends LCP, INP, CLS, FCP and TTFB to GA4 as `web_vitals` events (issue 555). Rendered only
 * where GA4 itself loads (consent given, production host), so a reject or a staging host sends
 * nothing; it uses gtag.js that is already there, so no new host and no CSP change.
 */
export function WebVitals() {
  useReportWebVitals(report);
  return null;
}
