import { FetchError } from "@medusajs/js-sdk";
import type { Text } from "./i18n";
import { errorText } from "./sdk";

// Expected restock records (issue 319): what GET /admin/expected-restocks returns, and the checks
// the product widget makes before it asks the server (which checks again).

export type ExpectedRestock = {
  id: string;
  variant_id: string;
  quantity: number;
  /** A calendar day `YYYY-MM-DD`, the shop's day in Asia/Dhaka. */
  expected_date: string;
  supplier_name: string | null;
  reference: string | null;
  status: "open" | "received" | "cancelled";
  received_quantity: number | null;
  updated_at?: string;
};

/** Today as the shop's calendar day (`YYYY-MM-DD`, Asia/Dhaka), as the backend's `shopToday`. */
export const dhakaToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(now);

/** A calendar day as a moment `shortDay` shows as that same day in Dhaka. */
export const dayIso = (day: string) => `${day}T00:00:00+06:00`;

/** The quantity box: a whole number from 1 to 100,000 (the server's limits), else null. */
export function restockQuantity(text: string): number | null {
  const s = text.trim();
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= 100_000 ? n : null;
}

/** The date box: a `YYYY-MM-DD` day that is today or later, else null. */
export function restockDate(text: string, today = dhakaToday()): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && text >= today ? text : null;
}

/** How many closed records the widget keeps under "Received and cancelled". */
export const CLOSED_SHOWN = 5;

/** Open records (soonest first, as the server sends them) and the latest closed ones. */
export function splitRestocks(rows: ExpectedRestock[]) {
  return {
    open: rows.filter((r) => r.status === "open"),
    closed: rows
      .filter((r) => r.status !== "open")
      .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
      .slice(0, CLOSED_SHOWN),
  };
}

/**
 * The server's answer for `t()`, as returned. A 409 means another stock change held the lock and
 * nothing was written, so the staff member is also told to try again.
 */
export function restockError(err: unknown): Text {
  const text = errorText(err);
  if (!(err instanceof FetchError) || err.status !== 409) return text;
  return {
    en: /try again/i.test(text.en) ? text.en : `${text.en} Try again.`,
    bn: "স্টকে আরেকটি পরিবর্তন চলছে। আবার চেষ্টা করুন।",
  };
}
