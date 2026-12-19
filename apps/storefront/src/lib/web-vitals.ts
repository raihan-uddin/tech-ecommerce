// Real-user Web Vitals for GA4 (issue 555). Pure mapping from a metric Next reports to the
// parameters of one `web_vitals` event; the component that sends it is
// components/analytics/WebVitals.tsx, mounted only where GA4 itself loads (the production
// domain; Consent Mode keeps it cookieless until the visitor accepts).

export const VITALS = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;
export type VitalName = (typeof VITALS)[number];

/** The part of a web-vitals metric we read (Next's `useReportWebVitals` passes this shape). */
export interface VitalMetric {
  name: string;
  value: number;
  rating?: string;
  id: string;
  navigationType?: string;
}

export interface VitalEventParams {
  metric_name: VitalName;
  /** Whole milliseconds; CLS (unitless) times 1000, rounded, so GA4 can sum and average it. */
  metric_value: number;
  metric_rating: "good" | "needs-improvement" | "poor";
  metric_id: string;
  page_type: string;
  /** The page's language: `en` or `bn`. */
  locale: "en" | "bn";
  /** The client id from client.json (one build serves one shop), so shops can be compared. */
  client: string;
  navigation_type?: string;
  /** A vital is not an interaction: it must not end a "bounce". */
  non_interaction: true;
}

const RATINGS = ["good", "needs-improvement", "poor"] as const;
const isVital = (n: string): n is VitalName => (VITALS as readonly string[]).includes(n);

/** Where a metric was measured: short fixed words, never an address or anything about a person. */
export interface VitalContext {
  page_type: string;
  locale: "en" | "bn";
  client: string;
}

/** The GA4 event params for one metric, or null for a metric we do not send (FID) or a bad value. */
export function vitalEvent(m: VitalMetric, ctx: VitalContext): VitalEventParams | null {
  if (!isVital(m.name) || !Number.isFinite(m.value) || m.value < 0) return null;
  const rating = RATINGS.find((r) => r === m.rating);
  if (!rating) return null;
  return {
    metric_name: m.name,
    metric_value: Math.round(m.name === "CLS" ? m.value * 1000 : m.value),
    metric_rating: rating,
    metric_id: m.id,
    page_type: ctx.page_type,
    locale: ctx.locale,
    client: ctx.client,
    ...(m.navigationType ? { navigation_type: m.navigationType } : {}),
    non_interaction: true,
  };
}

// Pages whose type the address gives away. A category and a product both live at the root
// (/{category}/{product}), so those two are marked in the page itself (`data-page-type`).
const FIRST_SEGMENT: Record<string, string> = {
  search: "search",
  cart: "cart",
  checkout: "checkout",
  "order-confirmed": "order",
  account: "account",
  brands: "brands",
  brand: "brand",
  "price-list": "price-list",
  deals: "deals",
  compare: "compare",
  stores: "stores",
  "track-order": "tracking",
  "package-builder": "builder",
  contact: "info",
  about: "info",
  delivery: "info",
  warranty: "info",
  help: "info",
  faq: "info",
  terms: "info",
  privacy: "info",
  returns: "info",
  refund: "info",
  "payment-terms": "info",
  "emi-terms": "info",
  "reward-points": "info",
  "cookie-policy": "info",
  "corporate-sales": "info",
  "how-to-buy": "info",
};

/**
 * Page type for the event: the page's own `data-page-type` mark wins (product, category); then the
 * first address segment (after an optional `/bn`); `home` for the front page; else `other`.
 * Only a short fixed set of words is ever sent, never an address or a name.
 */
export function pageTypeOf(pathname: string, mark?: string | null): string {
  if (mark === "product" || mark === "category") return mark;
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] === "bn") segments.shift();
  if (!segments.length) return "home";
  return FIRST_SEGMENT[segments[0]!] ?? "other";
}

/** The page's language for the event, from `<html lang>`: `bn`, else `en`. */
export function localeOf(lang: string | null | undefined): "en" | "bn" {
  return lang === "bn" ? "bn" : "en";
}
