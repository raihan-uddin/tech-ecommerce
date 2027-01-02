import { formatNumber, formatPrice } from "@technova/ui";
import { isOrderId } from "./admin-api.ts";
import { SHIPMENTS } from "./messages.ts";
import { dayText, orderNumber, PAGE_SIZE } from "./orders.ts";

/**
 * Shipments and courier performance (issue 581, B14 176:2543): what is in the URL, what GET
 * /admin/shipments is asked, and how a row reads. Nothing is counted or filtered here: the list,
 * its counts and the figures per courier come from the same rows on the server
 * (apps/backend/src/lib/shipments-list.ts, courier-performance.ts).
 */
export const TABS = [
  "all",
  "waiting",
  "booked",
  "on_the_way",
  "on_hold",
  "failed",
  "returning",
  "delivered",
] as const;
export type Tab = (typeof TABS)[number];
export type Group = Exclude<Tab, "all">;

/** One row of GET /admin/shipments (ShipmentRow in the backend). */
export type Shipment = {
  /** The parcel's own id. */
  id: string;
  order_id: string;
  display_id: number;
  parcel: { n: number; count: number };
  packed_at: string;
  updated_at: string;
  customer: string | null;
  /** Only sent to a role with `customers.view`. */
  phone?: string | null;
  area: string | null;
  courier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  group: Group;
  status: string | null;
  raw_status: string | null;
  not_arrived: "came_back" | "lost" | null;
  by_hand: boolean;
  own_delivery: boolean;
  carried_by: string | null;
  sandbox: boolean;
  booking_unclear: boolean;
  /** Whole taka; null = not certain. */
  cod_amount: number | null;
};

type Cash = { total: number; unsure: number };
export type ShipmentsResponse = {
  shipments: Shipment[];
  count: number;
  counts: Record<Tab, number>;
  cod: Cash & { tests: number; own: Cash };
  couriers: string[];
  capped: boolean;
  /** The days the server used (YYYY-MM-DD); it narrows them for a limited role. */
  from?: string;
  to?: string;
  own_location: boolean;
};

export type ListParams = {
  tab: Tab;
  courier: string;
  /** Only the parcels that Courier performance counts. */
  counted: boolean;
  /** Days the parcel was packed, YYYY-MM-DD, or "". */
  from: string;
  to: string;
  page: number;
  /** The order open in the drawer. */
  order: string;
};
export const DEFAULTS: ListParams = {
  tab: "all",
  courier: "",
  counted: false,
  from: "",
  to: "",
  page: 1,
  order: "",
};

/** A day of this century that exists: a half-typed year is none yet. */
export function isDay(value: string): boolean {
  if (!/^20\d\d-\d\d-\d\d$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(+at) && at.toISOString().slice(0, 10) === value;
}

/** The list's state from the page's URL; anything unknown is the default. */
export function parseParams(search: URLSearchParams): ListParams {
  const page = Number(search.get("page"));
  const day = (key: string) => {
    const value = search.get(key) ?? "";
    return isDay(value) ? value : "";
  };
  const order = search.get("order") ?? "";
  return {
    tab: TABS.find((t) => t === search.get("tab")) ?? "all",
    courier: (search.get("courier") ?? "").trim().slice(0, 100),
    counted: search.get("counted") === "1",
    from: day("from"),
    to: day("to"),
    page: Number.isInteger(page) && page > 1 && page <= 10_000 ? page : 1,
    order: isOrderId(order) ? order : "",
  };
}

/** The page's query string for this state, without the defaults. */
export function toSearch(p: ListParams): string {
  const out = new URLSearchParams();
  if (p.tab !== "all") out.set("tab", p.tab);
  if (p.courier) out.set("courier", p.courier);
  if (p.counted) out.set("counted", "1");
  if (p.from) out.set("from", p.from);
  if (p.to) out.set("to", p.to);
  if (p.page > 1) out.set("page", String(p.page));
  if (p.order) out.set("order", p.order);
  return out.toString();
}

/** The page with this state. */
export function shipmentsHref(p: Partial<ListParams>): string {
  const qs = toSearch({ ...DEFAULTS, ...p });
  return qs ? `/orders/shipments?${qs}` : "/orders/shipments";
}

/** The request for this state. */
export function shipmentsPath(p: ListParams): `/admin/${string}` {
  const out = new URLSearchParams({
    status: p.tab,
    limit: String(PAGE_SIZE),
    offset: String((p.page - 1) * PAGE_SIZE),
  });
  if (p.courier) out.set("courier", p.courier);
  if (p.counted) out.set("counted", "1");
  if (p.from) out.set("from", p.from);
  if (p.to) out.set("to", p.to);
  return `/admin/shipments?${out.toString()}`;
}

/** Any filter narrows the list (the tab is not a filter: its count shows). */
export const isFiltered = (p: ListParams): boolean => !!(p.courier || p.counted || p.from || p.to);

/** The days the list is about, in words; null = all of them. */
export function rangeText(from: string | undefined, to: string | undefined): string | null {
  if (from && to) return SHIPMENTS.range(dayText(from), dayText(to));
  if (from) return SHIPMENTS.rangeFrom(dayText(from));
  return to ? SHIPMENTS.rangeTo(dayText(to)) : null;
}

/** "#1042", and "#1042 (2/3)" when the order has more parcels. */
export const parcelName = (s: Pick<Shipment, "display_id" | "parcel">): string =>
  orderNumber(s.display_id) +
  (s.parcel.n > 0 && s.parcel.count > 1 ? ` (${s.parcel.n}/${s.parcel.count})` : "");

/** The exact step where it is known, else the tab's own words. */
export function statusText(
  s: Pick<Shipment, "group" | "status" | "own_delivery" | "not_arrived">,
): string {
  if (s.not_arrived) return SHIPMENTS.notArrived[s.not_arrived];
  // A courier's "failed attempt" also covers a hold; the group tells the two apart. "Handed to
  // courier" is not true for a parcel our own people bring.
  const vague = s.own_delivery ? "handed_to_courier" : "failed_attempt";
  const exact =
    s.status && s.status !== vague
      ? (SHIPMENTS.status as Partial<Record<string, string>>)[s.status]
      : undefined;
  return exact ?? SHIPMENTS.tabs[s.group];
}

/** The cash a parcel brings, as its label says it. */
export function codText(s: Pick<Shipment, "cod_amount" | "sandbox">): string {
  if (s.sandbox) return SHIPMENTS.cod.test;
  if (s.cod_amount === null) return SHIPMENTS.cod.unsure;
  return s.cod_amount === 0 ? SHIPMENTS.cod.none : formatPrice(s.cod_amount);
}

/** A tracking link only when it is a web address: staff may have pasted anything. */
export function trackingHref(s: Pick<Shipment, "tracking_url" | "sandbox">): string | null {
  if (s.sandbox || !s.tracking_url || !URL.canParse(s.tracking_url)) return null;
  const { protocol, href } = new URL(s.tracking_url);
  return protocol === "https:" || protocol === "http:" ? href : null;
}

// --- Labels: GET /admin/parcel-labels, one PDF with the parcels of the chosen orders ---

/** A label is for a parcel that still has to arrive. */
export const printable = (s: Pick<Shipment, "group" | "order_id">): boolean =>
  s.group !== "delivered" && s.group !== "returning" && isOrderId(s.order_id);

/** A page holds at most 50 parcels, and so never more orders than the route prints at once. */
export function labelsHref(
  rows: readonly Pick<Shipment, "order_id">[],
  size: "100x150" | "a4",
  locale: "en" | "bn",
): string {
  const ids = [...new Set(rows.map((r) => r.order_id))].join(",");
  return `/api/admin/parcel-labels?size=${size}&locale=${locale}&order_ids=${ids}`;
}

// --- Courier performance: GET /admin/shipments/performance ---

export const PERFORMANCE_PATH = "/admin/shipments/performance";

/** One courier's figures (CourierPerformance in the backend). */
export type Performance = {
  courier: string | null;
  parcels: number;
  open: number;
  booked: number;
  delivered: number;
  returned: number;
  lost: number;
  failed: number;
  by_api: number;
  days: number | null;
  timed: number;
};
export type PerformanceResponse = {
  couriers: Performance[];
  tests: number;
  /** Bookings cancelled before the courier picked the parcel up: in no courier's figures. */
  cancelled: number;
  capped: boolean;
  from: string;
  to: string;
  own_location: boolean;
};

/** Below this, one parcel moves a percentage by more than ten points. */
export const PERCENT_FROM = 10;

/** "3 of 4", and the percentage only when there are enough parcels for one. */
export function share(n: number, of: number): { text: string; percent: string | null } {
  const P = SHIPMENTS.performance;
  const rounded = Math.round((n / of) * 100);
  // One lost parcel in 1,000 is not "0%", and 999 delivered of 1,000 are not "100%".
  const percent =
    rounded === 0 && n > 0
      ? P.underOnePercent
      : rounded === 100 && n < of
        ? P.overNinetyNine
        : P.percent(String(rounded));
  return {
    text: P.outOf(formatNumber(n), formatNumber(of)),
    percent: of >= PERCENT_FROM ? percent : null,
  };
}

/** "1.8 days", "1 day", "Under 1 day"; null while no time is known. */
export function daysText(days: number | null): string | null {
  const P = SHIPMENTS.performance;
  if (days === null) return null;
  return days < 1 ? P.underOneDay : P.days(String(days));
}
