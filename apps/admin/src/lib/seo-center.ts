import { SEO_CENTER } from "./messages.ts";

/**
 * SEO & growth (issue 587): what the SEO Center reads from the existing routes
 * (apps/backend/src/api/admin/seo/*) and the few choices it makes from them. The API decides
 * everything else: rights (content.view to read, content.publish for the buttons), the once-an-
 * hour limit of "Send all pages" and the audit log.
 */

export type Outcome = "success" | "incomplete" | "failed" | "never";

export const ISSUE_TYPES = [
  "mistaken_noindex",
  "duplicate_title",
  "featured_intro",
  "discontinued",
  "missing_meta",
  "out_of_stock",
  "missing_alt",
] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];
export type Impact = "high" | "medium" | "low";

/** As lib/seo-issues.ts IMPACT_OF. */
export const IMPACT: Record<IssueType, Impact> = {
  mistaken_noindex: "high",
  duplicate_title: "high",
  featured_intro: "high",
  discontinued: "high",
  missing_meta: "medium",
  out_of_stock: "medium",
  missing_alt: "low",
};

/** GET /admin/seo/issues?limit=1, as far as the screen reads it. */
export type IssuesAnswer = {
  generated_at: string | null;
  complete: boolean;
  last_outcome: Outcome;
  total: number;
  counts: Partial<Record<string, number>>;
};

export type SitemapsAnswer = {
  generated_at: string | null;
  complete: boolean;
  last_outcome: Outcome;
  en: number;
  bn: number;
  files: { path: string; urls: number; ok: boolean }[];
  site_url: string | null;
};

export type IndexNowLog = {
  day: string;
  count: number;
  last_at: string;
  last_status: number | null;
  last_urls: number;
  last_submit_all_at?: string;
};

export type IndexNowAnswer = { enabled: boolean; key_url: string | null; log: IndexNowLog | null };

export type FeedsAnswer = {
  available: boolean;
  site_url: string | null;
  included?: number;
  excluded?: Record<string, number>;
  shipping?: "shown" | "missing";
  inside?: number | null;
  outside?: number | null;
};

export function seoRights(permissions: readonly string[]) {
  return {
    view: permissions.includes("content.view"),
    /** The buttons: run the report, count the sitemaps, send all pages. */
    publish: permissions.includes("content.publish"),
    /** The products without SEO text (the products overview). */
    catalogue: permissions.includes("catalogue.view"),
  };
}
export type SeoRights = ReturnType<typeof seoRights>;

/** Tells a report that never ran apart from one that failed or did not finish. */
export function reportState(data?: {
  last_outcome: Outcome;
  complete: boolean;
}): "never" | "unfinished" | "done" {
  if (!data || data.last_outcome === "never") return "never";
  if (data.last_outcome !== "success" || !data.complete) return "unfinished";
  return "done";
}

/** The Dhaka calendar day, as the IndexNow log's `day`. */
export const dhakaDay = (now: Date): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(now);

/** Pages sent today: the log counts per Dhaka day, so yesterday's count is 0 today. */
export function sentToday(log: IndexNowLog | null, now: Date): number {
  return log && log.day === dhakaDay(now) ? log.count : 0;
}

/** The feed files of the shop, or null without a plain http(s) address. */
export function feedLinks(site: string | null): { google: string; meta: string } | null {
  if (!site) return null;
  let url: URL;
  try {
    url = new URL(site);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
    return null;
  }
  return { google: `${url.origin}/feeds/google.xml`, meta: `${url.origin}/feeds/meta.csv` };
}

/** The product's SEO card on its screen (`id="seo"`). */
export const productSeoHref = (id: string) => `/catalogue/products/${encodeURIComponent(id)}#seo`;

export type SendRefusal = keyof typeof SEO_CENTER.indexNow.errors;

/** What "Send all pages" says when the API refuses it (routes/admin/seo/indexnow POST). */
export function sendRefusal(status: number, enabled: boolean): SendRefusal {
  if (status === 429) return "wait";
  if (status === 409) return enabled ? "busy" : "off";
  if (status === 502) return "sitemap";
  if (status === 403) return "forbidden";
  return "error";
}
