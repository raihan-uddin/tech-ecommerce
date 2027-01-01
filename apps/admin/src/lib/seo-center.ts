import { CRAWLER_IDS, type CrawlerId } from "@technova/clients/robots";
import {
  emptySeoTemplates,
  SEO_PAGE_TYPE_KEYS,
  templateProblem,
  type SeoTemplates,
} from "@technova/clients/seo-templates";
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
    /** The products without SEO text and the indexing list (the catalogue). */
    catalogue: permissions.includes("catalogue.view"),
    /** Templates and crawlers: the settings route takes content.publish or settings.edit. */
    settings: canEditSettings(permissions),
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

/** The shop's public origin, or null without a plain http(s) address. */
export function siteOrigin(site: string | null): string | null {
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
  return url.origin;
}

/** The feed files of the shop, or null without a plain http(s) address. */
export function feedLinks(site: string | null): { google: string; meta: string } | null {
  const origin = siteOrigin(site);
  return origin ? { google: `${origin}/feeds/google.xml`, meta: `${origin}/feeds/meta.csv` } : null;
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

// --- Slice 2 (issue 587): templates, redirects, indexing and crawlers ------------------------

/** Who may change templates and crawlers: the settings route takes either (route-table.ts). */
export const canEditSettings = (permissions: readonly string[]) =>
  permissions.includes("content.publish") || permissions.includes("settings.edit");

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const hasKeys = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).sort().join() === [...keys].sort().join();

export const TEMPLATE_FIELDS = ["title", "description"] as const;
export const TEMPLATE_LANGS = ["en", "bn"] as const;

/** `{value: SeoTemplates}`: every page type, both fields, both languages, each a valid template. */
export function isTemplatesBody(json: unknown): boolean {
  if (!isPlain(json) || !hasKeys(json, ["value"])) return false;
  const value = json.value;
  if (!isPlain(value) || !hasKeys(value, SEO_PAGE_TYPE_KEYS)) return false;
  return SEO_PAGE_TYPE_KEYS.every((type) => {
    const pair = value[type];
    return (
      isPlain(pair) &&
      hasKeys(pair, TEMPLATE_FIELDS) &&
      TEMPLATE_FIELDS.every((field) => {
        const text = pair[field];
        return (
          isPlain(text) &&
          hasKeys(text, TEMPLATE_LANGS) &&
          TEMPLATE_LANGS.every(
            (lang) =>
              typeof text[lang] === "string" &&
              templateProblem(type, field, text[lang] as string) === null,
          )
        );
      })
    );
  });
}

/** Any template of the form that cannot be saved. */
export const templatesHaveProblem = (value: SeoTemplates): boolean =>
  SEO_PAGE_TYPE_KEYS.some((type) =>
    TEMPLATE_FIELDS.some((field) =>
      TEMPLATE_LANGS.some((lang) => templateProblem(type, field, value[type][field][lang])),
    ),
  );

/** A stored value with every page type filled in ("" where nothing is saved). */
export function templatesOf(stored: unknown): SeoTemplates {
  const out = emptySeoTemplates();
  if (!isPlain(stored)) return out;
  for (const type of SEO_PAGE_TYPE_KEYS) {
    for (const field of TEMPLATE_FIELDS) {
      for (const lang of TEMPLATE_LANGS) {
        const text = (stored[type] as Record<string, Record<string, unknown>> | undefined)?.[
          field
        ]?.[lang];
        if (typeof text === "string") out[type][field][lang] = text;
      }
    }
  }
  return out;
}

/** `{value: {blocked: [...]}}`: known crawler ids, each once. */
export function isRobotsBody(json: unknown): boolean {
  if (!isPlain(json) || !hasKeys(json, ["value"])) return false;
  const value = json.value;
  if (!isPlain(value) || !hasKeys(value, ["blocked"]) || !Array.isArray(value.blocked)) {
    return false;
  }
  const ids: readonly string[] = CRAWLER_IDS;
  const blocked = value.blocked as unknown[];
  return (
    blocked.every((id) => typeof id === "string" && ids.includes(id)) &&
    new Set(blocked).size === blocked.length
  );
}

/** The blocked crawlers as saved, known ids only, in registry order. */
export function blockedOf(stored: unknown): CrawlerId[] {
  const raw = isPlain(stored) && Array.isArray(stored.blocked) ? stored.blocked : [];
  return CRAWLER_IDS.filter((id) => raw.includes(id));
}

/** Longest path the API takes (lib/redirects.ts MAX_REDIRECT_PATH). */
export const REDIRECT_PATH_MAX = 500;
const SITE_PATH = /^\/(?![/\\])[^\s\\?#]*$/;

/** A path of this shop as a redirect takes it: starts with /, no domain, ? or #. */
export const isSitePath = (path: string): boolean =>
  path.length <= REDIRECT_PATH_MAX && SITE_PATH.test(path);

export type RedirectForm = { from: string; to: string; type: "301" | "410" };
export type Redirect = {
  id: string;
  from_path: string;
  to_path: string | null;
  type: "301" | "410";
  created_at?: string;
};

/**
 * What the Add form sends: `{from_path, to_path}` for a move, `{from_path, type: "410"}` for a
 * gone page. The API normalises and checks the rest (loops, reserved paths, language prefixes).
 */
export function redirectBody(form: RedirectForm): Record<string, string> {
  const from_path = form.from.trim();
  return form.type === "410"
    ? { from_path, type: "410" }
    : { from_path, to_path: form.to.trim(), type: "301" };
}

/** Which field of the Add form is wrong, before anything is sent. */
export function redirectProblem(form: RedirectForm): {
  from?: "path";
  to?: "path" | "need" | "same";
} {
  const body = redirectBody(form);
  const out: { from?: "path"; to?: "path" | "need" | "same" } = {};
  if (!isSitePath(body.from_path!)) out.from = "path";
  if (form.type === "301") {
    if (!body.to_path) out.to = "need";
    else if (!isSitePath(body.to_path)) out.to = "path";
    else if (body.to_path === body.from_path) out.to = "same";
  }
  return out;
}

/** The pass-through's check of a new redirect: the Add form's shape and nothing else. */
export function isRedirectBody(json: unknown): boolean {
  if (!isPlain(json)) return false;
  const keys = Object.keys(json);
  if (!keys.every((k) => ["from_path", "to_path", "type"].includes(k))) return false;
  const { from_path, to_path, type = "301" } = json;
  if (typeof from_path !== "string" || !isSitePath(from_path)) return false;
  if (type === "410") return to_path === undefined;
  return type === "301" && typeof to_path === "string" && isSitePath(to_path);
}

export const INDEX_FILTERS = [
  "noindex",
  "indexable",
  "draft",
  "no_photo",
  "unapproved_copy",
  "unchecked_copy",
  "staff",
  "all",
] as const;
export type IndexFilter = (typeof INDEX_FILTERS)[number];
export type IndexReason = Exclude<IndexFilter, "noindex" | "indexable" | "all">;
export type IndexabilityAnswer = {
  products: {
    id: string;
    title: string;
    handle: string;
    indexable: boolean;
    reasons: IndexReason[];
  }[];
  count: number;
  counts: Partial<Record<IndexFilter, number>>;
  site_url: string | null;
};

/** The page size of the Indexing and Redirects lists. */
export const LIST_PAGE = 50;

/** "1–50 of 120" for a page that starts at `offset`. */
export function pageRange(offset: number, shown: number, count: number) {
  return { from: count === 0 ? 0 : offset + 1, to: offset + shown, count };
}
