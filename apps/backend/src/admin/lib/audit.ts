import { formatTaka } from "./money";

// Activity log viewer (#295 launch part) over GET /admin/audit (#663). The server filters; this
// file only builds the query and shows an entry's before → after as readable rows.

export type Text = { en: string; bn: string };

/** Action filters: a value ending in "." matches every action with that prefix (server rule). */
export const ACTION_GROUPS: { value: string; label: Text }[] = [
  { value: "price.", label: { en: "Prices", bn: "দাম" } },
  { value: "cost.", label: { en: "Cost prices", bn: "ক্রয়মূল্য" } },
  { value: "stock.", label: { en: "Stock", bn: "স্টক" } },
  { value: "order.", label: { en: "Orders", bn: "অর্ডার" } },
  { value: "products.", label: { en: "Products", bn: "পণ্য" } },
  { value: "role.", label: { en: "Roles", bn: "ভূমিকা" } },
  { value: "user.", label: { en: "Staff accounts", bn: "কর্মীর অ্যাকাউন্ট" } },
  { value: "login.", label: { en: "Sign-ins", bn: "সাইন-ইন" } },
  { value: "settings.", label: { en: "Settings", bn: "সেটিংস" } },
  { value: "tax_rate.", label: { en: "VAT", bn: "ভ্যাট" } },
];

export type AuditFilters = {
  action: string; // "" = all
  entity_type: string;
  entity_id: string;
  source: "" | "medusa" | "payload" | "system";
  from: string; // yyyy-mm-dd, Dhaka day
  to: string;
};

export const NO_FILTERS: AuditFilters = {
  action: "",
  entity_type: "",
  entity_id: "",
  source: "",
  from: "",
  to: "",
};

/** Query for GET /admin/audit. Dates are whole days in Dhaka time (UTC+6, no DST). */
export function auditQuery(f: AuditFilters, limit: number, offset: number) {
  return {
    action: f.action || undefined,
    entity_type: f.entity_type.trim() || undefined,
    entity_id: f.entity_id.trim() || undefined,
    source: f.source || undefined,
    from: f.from ? `${f.from}T00:00:00.000+06:00` : undefined,
    to: f.to ? `${f.to}T23:59:59.999+06:00` : undefined,
    limit,
    offset,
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

/** Shown value: money fields as ৳, objects/arrays as JSON, empty as "—". */
export function show(key: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "number" && /(amount|price|cost)/.test(key)) return formatTaka(v);
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** Changed fields only, as dotted paths: [{key, before, after}]. */
export function diffRows(before: unknown, after: unknown) {
  const b = flatten(before);
  const a = flatten(after);
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]))
    .sort()
    .map((key) => ({ key, before: show(key, b[key]), after: show(key, a[key]) }));
}
