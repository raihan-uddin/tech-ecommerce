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
  to_pack: { id: string; quantity: number }[];
  to_send: boolean;
  parcel_waiting: boolean;
  earlier_parcel: boolean;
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

/**
 * Beside the status of a row whose products still have to leave (`to_send`, issue 2090). A
 * pickup order is not sent: its products are to pack for the counter.
 */
export const toSendText = (row: Pick<QueueRow, "delivery">): Text =>
  row.delivery === "pickup"
    ? { en: "Products to pack", bn: "পণ্য প্যাক করতে হবে" }
    : { en: "Parcel to send", bn: "পার্সেল পাঠাতে হবে" };

/** Units still to pack on a row, for the note under "Parcel to send". */
export const leftToPack = (row: Pick<QueueRow, "to_pack">): number =>
  row.to_pack.reduce((n, i) => n + i.quantity, 0);

export const leftToPackText = (n: number): Text => ({
  en: `${n} left to pack`,
  bn: `${n}টি প্যাক করা বাকি`,
});

/** A cancelled parcel of the order may still be booked at the courier (`earlier_parcel`). */
export const EARLIER_PARCEL: Text = {
  en: "Earlier parcel may still be booked: ask the courier",
  bn: "আগের পার্সেলের বুকিং এখনো থাকতে পারে: কুরিয়ারকে জিজ্ঞেস করুন",
};

/**
 * For the bulk "Mark packed" question: how many of the chosen orders already have a parcel
 * packed or sent, so only the rest of their products is marked. Null when none.
 */
export function partlySentText(rows: QueueRow[]): Text | null {
  const n = rows.filter((r) => r.to_send).length;
  return n
    ? {
        en: `${n} of them already had a parcel: only the products left are marked.`,
        bn: `এর মধ্যে ${n}টি অর্ডারের আগেও পার্সেল হয়েছে: শুধু বাকি পণ্যগুলো প্যাক হয়েছে বলে মার্ক হবে।`,
      }
    : null;
}

/**
 * After a bulk "Mark packed" with refusals: the count, and why the first order was refused
 * (`reason` as `errorText` gives it). With more than one, staff open the orders to see why.
 */
export function notPackedText(failed: number, firstDisplayId: number, reason: Text): Text {
  const more = failed > 1;
  return {
    en:
      `${failed} could not be packed. Order #${firstDisplayId}: ${reason.en}` +
      (more ? " Open those orders to see why." : ""),
    bn:
      `${failed}টি অর্ডার প্যাক করা যায়নি। অর্ডার #${firstDisplayId}: ${reason.bn}` +
      (more ? " কারণ দেখতে অর্ডারগুলো খুলুন।" : ""),
  };
}

/**
 * The chosen rows as "Print labels" reads them: a row with a parcel packed or on its way counts
 * as packed whatever its status (the replacement on a delivered order, a return with a new
 * product on its way).
 */
export const labelRows = (rows: QueueRow[]): { id: string; status: string }[] =>
  rows.map((r) => ({ id: r.id, status: r.parcel_waiting ? "packed" : r.status }));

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

/** The chosen rows that still have lines to pack. */
export function packable(rows: QueueRow[], selected: ReadonlySet<string>): QueueRow[] {
  return rows.filter((r) => selected.has(r.id) && r.to_pack.length > 0);
}

/** "2 x Camera, 1 x Cable", cut after `max` lines with "+N". */
export function itemsLine(items: QueueRow["items"], max = 2): string {
  const shown = items.slice(0, max).map((i) => `${i.quantity} x ${i.title}`);
  const more = items.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` +${more}` : "");
}
