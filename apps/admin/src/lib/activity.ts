import { formatPrice } from "@technova/ui";
import { ACTIVITY, PRICES } from "./messages.ts";
import { oldAdminHref, type Product } from "./product.ts";
import type { ProductStock } from "./stock.ts";

/**
 * The product screen's activity card (issue 2364): the last changes recorded for the product, its
 * variants and its stock (issue 2437), read from `GET /admin/audit` (`audit.view`). The server
 * decides which entries there are and what they show (cost only with `cost.view`, support-access
 * reasons only for `staff.manage`); this file only builds the request and turns an
 * entry's before → after into readable rows.
 */
export const HISTORY_LIMIT = 20;

/** The card's query. Every save on the screen that the log records marks it as old. */
export const activityKey = (productId: string) => ["product-activity", productId];

export const auditPath = (productId: string) =>
  `/admin/audit?${new URLSearchParams({
    product_id: productId,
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
  if (/^(stock|inventory|expected_restock|reorder_point)/.test(action)) return "stock";
  if (/^product\.check\./.test(action)) return "checks";
  if (/^product\.(content|seo)/.test(action)) return "text";
  if (/^(media|uploads|product\.documents)/.test(action)) return "photos";
  if (/^(products?|variant)\./.test(action)) return "details";
  return "other";
}

/** The kinds present, in a fixed order: chips appear only for what is there. */
export function kindsOf(entries: readonly AuditEntry[]): Kind[] {
  const order: Kind[] = ["details", "text", "prices", "stock", "photos", "checks", "other"];
  const seen = new Set(entries.map((e) => kindOf(e.action)));
  return order.filter((k) => seen.has(k));
}

/**
 * What an entry is about: the variant, for a product with several, and for stock the location.
 * Stock is kept under its stock item, so its variants (two can sell from one item) and the
 * locations' names come from the Stock card's data: without `stock.view` there is none.
 */
export function aboutIn(
  entry: AuditEntry,
  variants: Product["variants"],
  stock?: ProductStock,
): string | null {
  const [id, place] = (entry.entity_id ?? "").split(":");
  const named = { ...fields(entry.before), ...fields(entry.after) };
  const item = named.inventory_item_id ?? id;
  const about = (variants ?? []).filter(
    (v) =>
      v.id === id ||
      v.id === named.variant_id ||
      stock?.views.some((s) => s.id === v.id && s.itemIds.includes(item as string)),
  );
  const names =
    (variants ?? []).length > 1
      ? about.map((v) => PRICES.variant(v.title || PRICES.untitled, v.sku))
      : [];
  const location = (key: unknown) =>
    key === "all" ? ACTIVITY.allLocations : stock?.locations.find((l) => l.id === key)?.name;
  const from = location(named.from_location_id);
  const to = location(named.to_location_id);
  const where = !stock
    ? null
    : from && to
      ? `${from} → ${to}`
      : (location(place ?? named.location_id) ??
        // A count upload keeps the location's name.
        (entry.action === "stock.count" ? (named.location as string | undefined) : undefined));
  return [names.join(", "), where].filter(Boolean).join(" · ") || null;
}

const fields = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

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

/** A variant's `prices`, or its quantity prices (`tiers`): "৳5,000", "5+: ৳4,700". */
const pricesText = (list: unknown[]): string | null => {
  const rows = list as { amount?: unknown; min_quantity?: unknown }[];
  if (!rows.every((r) => typeof r?.amount === "number")) return null;
  return rows
    .map((r) => `${r.min_quantity ? `${r.min_quantity}+: ` : ""}${formatPrice(r.amount as number)}`)
    .join(", ");
};

/** A whole time as JSON writes it. `Date.parse` alone also reads texts such as "call 5". */
const isTime = (v: string) => /^\d{4}-\d\d-\d\dT/.test(v) && !Number.isNaN(Date.parse(v));

/**
 * Shown value: money as ৳, times in Dhaka time (`checked_at` to the second), lists and objects as JSON, empty as "—", long
 * text cut.
 */
export function show(key: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  const leaf = key.split(".").pop() ?? key;
  if (typeof v === "number" && MONEY.test(leaf)) return formatPrice(v);
  if (Array.isArray(v) && /^(prices|tiers)$/.test(leaf)) {
    const prices = pricesText(v);
    if (prices !== null) return prices || "—";
  }
  if (typeof v === "string" && leaf.endsWith("_at") && isTime(v)) {
    return leaf.endsWith("checked_at") ? WHEN_EXACT.format(new Date(v)) : whenOf(v);
  }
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

const WHEN_PARTS = {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Dhaka",
} as const;
const WHEN = new Intl.DateTimeFormat("en-GB", WHEN_PARTS);
const WHEN_EXACT = new Intl.DateTimeFormat("en-GB", { ...WHEN_PARTS, second: "2-digit" });

/** "30 Dec 2026, 16:00", Dhaka time. */
export const whenOf = (iso: string): string => WHEN.format(new Date(iso));

/**
 * The old admin's Activity log of this product, its variants and its stock, as the card (issue
 * 2443), or null without a valid host.
 */
export function activityLogHref(storeHost: string, productId: string): string | null {
  // The same host check as the product's own old-admin link.
  if (!oldAdminHref(storeHost, productId)) return null;
  const q = new URLSearchParams({ product_id: productId });
  return `https://admin.${storeHost}/app/settings/activity-log?${q}`;
}
