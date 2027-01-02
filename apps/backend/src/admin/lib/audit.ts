import { exactDate, shortDate } from "./dates";
import type { Lang, Text } from "./i18n";
import { formatTaka } from "./money";

// Activity log viewer (#295 launch part) over GET /admin/audit (#663). The server filters; this
// file only builds the query and shows an entry's before → after as readable rows.

/**
 * Action filters: a value ending in "." matches every action with that prefix, one
 * starting with "." every action with that ending (server rule).
 */
export const ACTION_GROUPS: { value: string; label: Text }[] = [
  { value: "price.", label: { en: "Prices", bn: "দাম" } },
  { value: "price_list.", label: { en: "Price lists", bn: "প্রাইস লিস্ট" } },
  { value: "promotions.", label: { en: "Promotions", bn: "প্রমোশন" } },
  { value: "cost.", label: { en: "Cost prices", bn: "কেনা দাম" } },
  { value: "stock.", label: { en: "Stock", bn: "স্টক" } },
  { value: "order.", label: { en: "Orders", bn: "অর্ডার" } },
  { value: "payment.", label: { en: "Payments and refunds", bn: "পেমেন্ট ও রিফান্ড" } },
  { value: "products.", label: { en: "Products", bn: "পণ্য" } },
  { value: "role.", label: { en: "Roles", bn: "রোল" } },
  { value: "user.", label: { en: "Staff accounts", bn: "স্টাফ অ্যাকাউন্ট" } },
  { value: "breakglass.", label: { en: "Support access given", bn: "সাপোর্ট অ্যাক্সেস দেওয়া" } },
  { value: "settings.", label: { en: "Settings", bn: "সেটিংস" } },
  { value: "tax_rate.", label: { en: "VAT", bn: "ভ্যাট" } },
  // Orders, customers, products, stock and this log.
  { value: ".export", label: { en: "Exports", bn: "এক্সপোর্ট" } },
];

/** Server-enforced row cap for CSV exports (#732). */
export const AUDIT_EXPORT_CAP = 50_000;
/** Entries shown in per-record History widgets (#732). */
export const HISTORY_LIMIT = 20;

export type AuditFilters = {
  action: string; // "" = all
  entity_type: string;
  entity_id: string;
  product_id: string; // the product with its variants and stock (issue 2443)
  source: "" | "medusa" | "payload" | "system";
  support: "" | "true" | "false"; // support access only, or everything else (issue 291)
  from: string; // yyyy-mm-dd, Dhaka day
  to: string;
};

export const NO_FILTERS: AuditFilters = {
  action: "",
  entity_type: "",
  entity_id: "",
  product_id: "",
  source: "",
  support: "",
  from: "",
  to: "",
};

/** Query for GET /admin/audit. Dates are whole days in Dhaka time (UTC+6, no DST). */
export function auditQuery(f: AuditFilters, limit: number, offset: number) {
  return {
    action: f.action || undefined,
    entity_type: f.entity_type.trim() || undefined,
    entity_id: f.entity_id.trim() || undefined,
    product_id: f.product_id.trim() || undefined,
    source: f.source || undefined,
    breakglass: f.support || undefined,
    from: f.from ? `${f.from}T00:00:00.000+06:00` : undefined,
    to: f.to ? `${f.to}T23:59:59.999+06:00` : undefined,
    limit,
    offset,
  };
}

/** Download URL for GET /admin/audit/export matching the current Activity log filters (#732). */
export function auditExportUrl(f: AuditFilters): string {
  const params = new URLSearchParams();
  if (f.action) params.set("action", f.action);
  if (f.entity_type.trim()) params.set("entity_type", f.entity_type.trim());
  if (f.entity_id.trim()) params.set("entity_id", f.entity_id.trim());
  if (f.product_id.trim()) params.set("product_id", f.product_id.trim());
  if (f.source) params.set("source", f.source);
  if (f.support) params.set("breakglass", f.support);
  if (f.from) params.set("from", `${f.from}T00:00:00.000+06:00`);
  if (f.to) params.set("to", `${f.to}T23:59:59.999+06:00`);
  const qs = params.toString();
  return `/admin/audit/export${qs ? `?${qs}` : ""}`;
}

/** Link to the Activity log screen pre-filtered to an entity and optionally expanded to an entry. */
export function activityLogUrl(opts: {
  entity_type?: string;
  entity_id?: string;
  entry?: string;
}): string {
  const params = new URLSearchParams();
  if (opts.entity_type) params.set("entity_type", opts.entity_type);
  if (opts.entity_id) params.set("entity_id", opts.entity_id);
  if (opts.entry) params.set("entry", opts.entry);
  const qs = params.toString();
  return `/app/settings/activity-log${qs ? `?${qs}` : ""}`;
}

const VALID_SOURCES = new Set<AuditFilters["source"]>(["", "medusa", "payload", "system"]);

/** Parses initial filters and expanded entry id from the Activity log URL query string. */
export function filtersFromSearch(search: string): {
  filters: AuditFilters;
  entry: string | null;
} {
  const params = new URLSearchParams(search);
  const rawSource = (params.get("source") ?? "") as AuditFilters["source"];
  const support = params.get("breakglass");
  return {
    filters: {
      action: params.get("action") ?? "",
      entity_type: params.get("entity_type") ?? "",
      entity_id: params.get("entity_id") ?? "",
      product_id: params.get("product_id") ?? "",
      source: VALID_SOURCES.has(rawSource) ? rawSource : "",
      support: support === "true" || support === "false" ? support : "",
      from: params.get("from") ?? "",
      to: params.get("to") ?? "",
    },
    entry: params.get("entry") || null,
  };
}

function flatten(v: unknown, prefix = "", out: Record<string, unknown> = {}) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else if (prefix) {
    out[prefix] = v;
  }
  return out;
}

/** Money by its name; whole names, since other entries count things ("total" of a list). */
const MONEY = /amount|price|cost|^(total|expected|in_hand|difference)$/;

/** A whole time as JSON writes it. `Date.parse` alone also reads texts such as "call 5". */
const isTime = (v: string) => /^\d{4}-\d\d-\d\dT/.test(v) && !Number.isNaN(Date.parse(v));

/**
 * Shown value: money fields as ৳, times in Dhaka time (`checked_at` to the second), objects/arrays
 * as JSON, empty as "—".
 */
export function show(key: string, v: unknown, lang: Lang = "en"): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "number" && MONEY.test(key)) return formatTaka(v);
  if (typeof v === "string" && key.endsWith("_at") && isTime(v)) {
    return key.endsWith("checked_at") ? exactDate(v, lang) : shortDate(v, lang);
  }
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** Changed fields only, as dotted paths: [{key, before, after}]. */
export function diffRows(before: unknown, after: unknown, lang: Lang = "en") {
  const b = flatten(before);
  const a = flatten(after);
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => k !== "_changed" && JSON.stringify(b[k]) !== JSON.stringify(a[k]))
    .sort()
    .map((key) => ({ key, before: show(key, b[key], lang), after: show(key, a[key], lang) }));
}
