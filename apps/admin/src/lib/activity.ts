import { formatPrice } from "@technova/ui";
import { oldAdminHref } from "./product.ts";

/**
 * The product screen's activity card (issue 2364): the last changes recorded for the product,
 * read from `GET /admin/audit` (`audit.view`) with the old admin's History filters (#732). The
 * server decides what an entry shows (support-access reasons only for `staff.manage`); this file
 * only builds the request and turns an entry's before → after into readable rows.
 */
export const HISTORY_LIMIT = 20;

export const auditPath = (entityId: string) =>
  `/admin/audit?${new URLSearchParams({
    entity_id: entityId,
    limit: String(HISTORY_LIMIT),
    offset: "0",
  })}` as const;

export type AuditEntry = {
  id: string;
  actor_user_id: string | null;
  actor_email?: string | null;
  actor_role: string | null;
  breakglass: boolean;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before?: unknown;
  after?: unknown;
  created_at: string;
};
export type AuditAnswer = { entries: AuditEntry[]; count: number };

/** What kind of change an entry is, for the filter chips. */
export type Kind = "details" | "text" | "prices" | "stock" | "photos" | "checks" | "other";

export function kindOf(action: string): Kind {
  if (/^(price|cost|price_list)\./.test(action)) return "prices";
  if (/^(stock|inventory)/.test(action)) return "stock";
  if (/^product\.check\./.test(action)) return "checks";
  if (/^product\.(content|seo)/.test(action)) return "text";
  if (/^(media|uploads|product\.documents)/.test(action)) return "photos";
  if (/^products?\./.test(action)) return "details";
  return "other";
}

/** The kinds present, in a fixed order: chips appear only for what is there. */
export function kindsOf(entries: readonly AuditEntry[]): Kind[] {
  const order: Kind[] = ["details", "text", "prices", "stock", "photos", "checks", "other"];
  const seen = new Set(entries.map((e) => kindOf(e.action)));
  return order.filter((k) => seen.has(k));
}

function flatten(v: unknown, prefix = "", out: Record<string, unknown> = {}) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else if (prefix) {
    out[prefix] = v;
  }
  return out;
}

/** Money by its name; whole names, since other entries count things (as the old admin). */
const MONEY = /amount|price|cost|^(total|expected|in_hand|difference)$/;
const LONG = 120;

/** Shown value: money as ৳, lists and objects as JSON, empty as "—", long text cut. */
export function show(key: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  const leaf = key.split(".").pop() ?? key;
  if (typeof v === "number" && MONEY.test(leaf)) return formatPrice(v);
  const text = typeof v === "object" ? JSON.stringify(v) : String(v);
  return text.length > LONG ? `${text.slice(0, LONG - 1)}…` : text;
}

export type DiffRow = { key: string; before: string; after: string };

/** Changed fields only, as dotted paths, sorted. */
export function diffRows(before: unknown, after: unknown): DiffRow[] {
  const b = flatten(before);
  const a = flatten(after);
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]))
    .sort()
    .map((key) => ({ key, before: show(key, b[key]), after: show(key, a[key]) }));
}

const WHEN = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Dhaka",
});

/** "30 Dec 2026, 16:00", Dhaka time. */
export const whenOf = (iso: string): string => WHEN.format(new Date(iso));

/** The old admin's Activity log filtered to this record, or null without a valid host. */
export function activityLogHref(storeHost: string, entityId: string): string | null {
  // The same host check as the product's own old-admin link.
  if (!oldAdminHref(storeHost, entityId)) return null;
  const q = new URLSearchParams({ entity_id: entityId });
  return `https://admin.${storeHost}/app/settings/activity-log?${q}`;
}
