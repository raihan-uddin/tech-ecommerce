import type { Text } from "./i18n";
import { COD_OUTCOMES, type CodOutcome } from "./orders";

// Order queue screen (#342): the row and filter shapes of GET /admin/order-queue and the labels
// the screen shows. All filtering and counting is done by the server.

export type QueueStatus =
  "new" | "paid" | "packed" | "shipped" | "delivered" | "cancelled" | "returns";
export type QueueTab = "all" | QueueStatus;
export type QueuePayment = "cod" | "showroom" | "other";
export type QueueDelivery = "inside_dhaka" | "outside_dhaka" | "pickup" | "other";

export type QueueRow = {
  id: string;
  display_id: number;
  created_at: string;
  customer: string | null;
  phone: string | null;
  district: string | null;
  items: { title: string; quantity: number }[];
  total: number;
  payment: QueuePayment;
  paid: boolean;
  cod_call: CodOutcome | null;
  delivery: QueueDelivery;
  courier: string | null;
  tracking_number: string | null;
  status: QueueStatus;
  /** Products are missing: paid without enough stock, or its reserved pieces are not there. */
  stock_short: boolean;
  to_pack: { id: string; quantity: number }[];
};

export type QueueResponse = {
  orders: QueueRow[];
  count: number;
  counts: Record<QueueTab, number>;
  districts: string[];
  /** Couriers of the date range's orders, by name. */
  couriers: string[];
  capped: boolean;
  /** The date range the server used (YYYY-MM-DD); it narrows it for a limited role. */
  from?: string;
  to?: string;
};

type Color = "grey" | "green" | "orange" | "red" | "blue" | "purple";

/** Tabs in working order. "Returns" = a return is not over yet (server: lib/order-status.ts). */
export const QUEUE_TABS: { tab: QueueTab; label: Text }[] = [
  { tab: "all", label: { en: "All", bn: "সব" } },
  { tab: "new", label: { en: "New", bn: "নতুন" } },
  { tab: "paid", label: { en: "Paid", bn: "পেইড" } },
  { tab: "packed", label: { en: "Packed", bn: "প্যাক হয়েছে" } },
  { tab: "shipped", label: { en: "Shipped", bn: "পাঠানো হয়েছে" } },
  { tab: "delivered", label: { en: "Delivered", bn: "ডেলিভারি হয়েছে" } },
  { tab: "returns", label: { en: "Returns", bn: "রিটার্ন" } },
  { tab: "cancelled", label: { en: "Cancelled", bn: "বাতিল" } },
];

export const STATUS: Record<QueueStatus, { label: Text; color: Color }> = {
  new: { label: { en: "New", bn: "নতুন" }, color: "orange" },
  paid: { label: { en: "Paid", bn: "পেইড" }, color: "blue" },
  packed: { label: { en: "Packed", bn: "প্যাক হয়েছে" }, color: "purple" },
  shipped: { label: { en: "Shipped", bn: "পাঠানো হয়েছে" }, color: "blue" },
  delivered: { label: { en: "Delivered", bn: "ডেলিভারি হয়েছে" }, color: "green" },
  cancelled: { label: { en: "Cancelled", bn: "বাতিল" }, color: "red" },
  returns: { label: { en: "Return", bn: "রিটার্ন" }, color: "grey" },
};

export const PAYMENT: Record<QueuePayment, Text> = {
  cod: { en: "Cash on delivery", bn: "ক্যাশ অন ডেলিভারি" },
  showroom: { en: "Pay at showroom", bn: "শোরুমে পেমেন্ট" },
  other: { en: "Other", bn: "অন্যান্য" },
};

export const DELIVERY: Record<QueueDelivery, Text> = {
  inside_dhaka: { en: "Inside Dhaka", bn: "ঢাকার ভেতরে" },
  outside_dhaka: { en: "Outside Dhaka", bn: "ঢাকার বাইরে" },
  pickup: { en: "Store pickup", bn: "শোরুম থেকে পিকআপ" },
  other: { en: "Other", bn: "অন্যান্য" },
};

/** COD call filter: "not called yet" plus the results of the Order handling box. */
export const COD_CALL_FILTER: { value: "none" | CodOutcome; label: Text }[] = [
  { value: "none", label: { en: "Not called yet", bn: "এখনো কল করা হয়নি" } },
  ...(Object.keys(COD_OUTCOMES) as CodOutcome[]).map((value) => ({
    value,
    label: COD_OUTCOMES[value].label,
  })),
];

/** Courier filter value for an order to deliver that has no courier yet (server: NO_COURIER). */
export const NO_COURIER = "none";

export type QueueFilters = {
  tab: QueueTab;
  payment: string;
  cod_call: string;
  delivery: string;
  district: string;
  courier: string;
  from: string;
  to: string;
};
export const NO_FILTERS: QueueFilters = {
  tab: "all",
  payment: "",
  cod_call: "",
  delivery: "",
  district: "",
  courier: "",
  from: "",
  to: "",
};

// A role without `customers.export` reads the queue in small pieces (server: query.ts): the
// first ROW_CAP rows of a result and at most RANGE_DAYS days at a time. The screen keeps inside
// both, so the server's refusal is never shown.
export const ROW_CAP = 200;
export const RANGE_DAYS = 31;

/** How many rows the pager may walk through. */
export function pagerCount(count: number, limited: boolean): number {
  return limited ? Math.min(count, ROW_CAP) : count;
}

const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** `min` / `max` for the two date boxes, so a limited role cannot pick a longer range. */
export function dateBounds(f: Pick<QueueFilters, "from" | "to">, limited: boolean) {
  return {
    fromMin: limited && f.to ? shiftDay(f.to, 1 - RANGE_DAYS) : undefined,
    fromMax: f.to || undefined,
    toMin: f.from || undefined,
    toMax: limited && f.from ? shiftDay(f.from, RANGE_DAYS - 1) : undefined,
  };
}

/** The CSV of the list as filtered now (GET, behind the staff session: a plain download link). */
export function exportUrl(f: QueueFilters): string {
  const query = new URLSearchParams(
    Object.entries(f).filter(([k, v]) => v && !(k === "tab" && v === "all")),
  ).toString();
  return `/admin/order-queue/export${query ? `?${query}` : ""}`;
}

/** The chosen rows that still have lines to pack; those with missing stock are packed one by one. */
export function packable(rows: QueueRow[], selected: ReadonlySet<string>) {
  const open = rows.filter((r) => selected.has(r.id) && r.to_pack.length > 0);
  return { toPack: open.filter((r) => !r.stock_short), short: open.filter((r) => r.stock_short) };
}

/** "2 x Camera, 1 x Cable", cut after `max` lines with "+N". */
export function itemsLine(items: QueueRow["items"], max = 2): string {
  const shown = items.slice(0, max).map((i) => `${i.quantity} x ${i.title}`);
  const more = items.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` +${more}` : "");
}
