import { toLatinDigits } from "../../lib/bd-mobile";
import type { Text } from "./i18n";
import { OWN_DELIVERY_NAME } from "./orders";

// The "Cash on delivery" screen (issue 499): GET and POST /admin/cod-cash. The server decides what
// may be recorded; nothing is decided here.

/** As src/lib/cod-cash.ts sends it; `amount` null = staff check the order. */
export type CodCashRow = {
  order_id: string;
  display_id: number;
  delivered_at: string;
  courier: string | null;
  own_delivery: boolean;
  carried_by: string | null;
  tracking_number: string | null;
  parcels: number;
  amount: number | null;
};
/** Staff said on the order page that the customer paid less than was to be collected (issue 1845). */
export type PaidLessRow = Omit<CodCashRow, "amount"> & {
  to_collect: number;
  paid: number;
  /** The Owner gave up the delivery charge (issue 1942). */
  given_up: { amount: number; note: string } | null;
  late: number;
  /** Came in after the charge was given up: the customer has paid too much. */
  overpaid: boolean;
  /** All the cash recorded on the order. */
  recorded: number;
  payment_id: string;
  recorded_at: string;
  recorded_by: string | null;
};
export const missingOf = (r: Pick<PaidLessRow, "to_collect" | "paid" | "late">) =>
  r.to_collect - r.paid - r.late;

export type CodCashResult = {
  order_id: string;
  display_id: number | null;
  result: "recorded" | "nothing_open" | "changed" | "check" | "failed";
  amount: number;
};

/** Orders in one confirm: MAX_COD_BATCH in src/lib/cod-cash.ts. */
export const MAX_ORDERS = 50;

export type Certain = CodCashRow & { amount: number };
export const certain = (r: CodCashRow): r is Certain => r.amount !== null;

export const totalOf = (rows: { amount: number }[]) => rows.reduce((sum, r) => sum + r.amount, 0);

const NOT_WRITTEN: Text = { en: "Not written down", bn: "নাম লেখা নেই" };

/** Who has the cash, as the order page says it: a courier, or own delivery and who carried it. */
export function carrierText(r: Pick<CodCashRow, "own_delivery" | "courier" | "carried_by">): Text {
  if (!r.own_delivery) return r.courier ? { en: r.courier, bn: r.courier } : NOT_WRITTEN;
  const name = r.carried_by ? ` · ${r.carried_by}` : "";
  return { en: OWN_DELIVERY_NAME.en + name, bn: OWN_DELIVERY_NAME.bn + name };
}

/** One filter choice per courier and per own person. Names are typed: case and spaces do not count. */
export const carrierKey = (r: CodCashRow) =>
  `${r.own_delivery ? "own" : "courier"}:${(r.own_delivery ? r.carried_by : r.courier)?.trim().replace(/\s+/g, " ").toLowerCase() ?? ""}`;

/** Couriers, then own people, by name, each with its number of orders. */
export function carriers(rows: CodCashRow[]): { key: string; label: Text; count: number }[] {
  const found = new Map<string, { key: string; label: Text; count: number }>();
  for (const r of rows) {
    const key = carrierKey(r);
    const seen = found.get(key);
    if (seen) seen.count++;
    else found.set(key, { key, label: carrierText(r), count: 1 });
  }
  return [...found.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Whole taka as typed ("12,500", "৳12500", Bangla digits too); null = empty or not an amount. */
export function takaTyped(text: string): number | null {
  const digits = toLatinDigits(text).replace(/[৳,\s]/g, "");
  return /^\d{1,9}$/.test(digits) ? Number(digits) : null;
}

/** As the server asks for a reason (src/api/admin/cod-cash/validators.ts). */
export const MIN_REASON = 3;
export const MAX_REASON = 200;
/** At every reason that the activity log keeps for ever: an erase cannot remove it there. */
export const NO_CUSTOMER_DETAILS: Text = {
  en: "No customer names, phone numbers or addresses: the reason stays in the activity log.",
  bn: "গ্রাহকের নাম, ফোন নম্বর বা ঠিকানা লিখবেন না: কারণটি অ্যাক্টিভিটি লগে থেকে যায়।",
};

/** Why an order was not recorded. */
export const NOT_RECORDED: Record<Exclude<CodCashResult["result"], "recorded">, Text> = {
  nothing_open: {
    en: "Nothing to record: the cash is already recorded, or the order was changed or cancelled. Open the order and look.",
    bn: "রেকর্ড করার কিছু নেই: ক্যাশ আগেই রেকর্ড হয়েছে, অথবা অর্ডারটি বদলেছে বা বাতিল হয়েছে। অর্ডারটি খুলে দেখে নিন।",
  },
  changed: {
    en: "The amount has changed. Look at the new amount in the list; if the shop has received it, tick the order and confirm again.",
    bn: "টাকার অঙ্ক বদলেছে। তালিকায় নতুন অঙ্ক দেখুন; দোকান সেই টাকা পেয়ে থাকলে অর্ডারটিতে টিক দিয়ে আবার কনফার্ম করুন।",
  },
  check: {
    en: "The amount is no longer certain. Open the order and check it.",
    bn: "টাকার অঙ্ক এখন আর নিশ্চিত নয়। অর্ডারটি খুলে দেখে নিন।",
  },
  failed: {
    en: "It could not be recorded. If the order is still in the list, try again. If it is no longer in the list, open the order; if it still shows money to pay, tell the developer.",
    bn: "রেকর্ড করা যায়নি। অর্ডারটি তালিকায় থাকলে আবার চেষ্টা করুন। তালিকায় আর না থাকলে অর্ডারটি খুলে দেখুন; সেখানে এখনো টাকা বাকি দেখালে ডেভেলপারকে জানান।",
  },
};
