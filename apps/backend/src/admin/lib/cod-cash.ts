import { toLatinDigits } from "../../lib/bd-mobile";
import type { Text } from "./i18n";

// The "Cash on delivery" screen (issue 499): GET and POST /admin/cod-cash. The server decides what
// may be recorded; nothing is decided here.

/** As src/lib/cod-cash.ts sends it; `amount` null = staff check the order. */
export type CodCashRow = {
  order_id: string;
  display_id: number;
  delivered_at: string;
  courier: string | null;
  tracking_number: string | null;
  parcels: number;
  amount: number | null;
};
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

/** Couriers and persons in the list with their number of orders, by name; "" = not written down. */
export function carriers(rows: CodCashRow[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.courier ?? "", (counts.get(r.courier ?? "") ?? 0) + 1);
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Whole taka as typed ("12,500", "৳12500", Bangla digits too); null = empty or not an amount. */
export function takaTyped(text: string): number | null {
  const digits = toLatinDigits(text).replace(/[৳,\s]/g, "");
  return /^\d{1,9}$/.test(digits) ? Number(digits) : null;
}

/** Why an order was not recorded. */
export const NOT_RECORDED: Record<Exclude<CodCashResult["result"], "recorded">, Text> = {
  nothing_open: {
    en: "Nothing to record: the cash is already recorded, or the order has changed.",
    bn: "রেকর্ড করার কিছু নেই: টাকা আগেই রেকর্ড হয়েছে, অথবা অর্ডারটি বদলেছে।",
  },
  changed: {
    en: "The amount has changed. Check it in the list and confirm again.",
    bn: "টাকার পরিমাণ বদলেছে। তালিকায় দেখে আবার কনফার্ম করুন।",
  },
  check: {
    en: "The amount is no longer certain. Open the order and check it.",
    bn: "টাকার পরিমাণ এখন আর নিশ্চিত নয়। অর্ডারটি খুলে দেখে নিন।",
  },
  failed: {
    en: "It could not be recorded. If the order is still in the list, try again.",
    bn: "রেকর্ড করা যায়নি। অর্ডারটি তালিকায় থাকলে আবার চেষ্টা করুন।",
  },
};
