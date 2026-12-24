// Stock count upload (#318): display rules only. The server reads the sheet, works out the diff
// and applies it (POST /admin/stock-count/preview and /apply); nothing is decided here.

import type { Text } from "./i18n";

export type CountChange = {
  line: number;
  sku: string;
  title: string;
  location: string;
  from: number;
  to: number;
};
export type CountIssue = { line: number; sku: string; problem: string; value: string };
export type CountPreview = {
  locations: string[];
  counted: number;
  changes: CountChange[];
  unchanged: number;
  issues: CountIssue[];
  token: string;
};
export type CountResult = {
  batch_id: string | null;
  updated: number;
  unchanged: number;
  issues: CountIssue[];
  /** Previewed changes that were not written (issue 1726); their stock is as it was. */
  not_applied: { line: number; sku: string; location: string; problem: string }[];
};

/** Rows shown per table; the totals above the tables always count every row. */
export const SHOWN_ROWS = 200;

const PROBLEMS: Record<string, Text> = {
  unknown_sku: {
    en: "No product has this SKU",
    bn: "এই SKU-র কোনো পণ্য নেই",
  },
  not_published: {
    en: "This product is not published",
    bn: "এই পণ্যটি পাবলিশ করা নেই",
  },
  negative: {
    en: "Quantity cannot be less than 0",
    bn: "পরিমাণ 0-র কম হতে পারে না",
  },
  not_a_whole_number: {
    en: "Quantity must be a whole number (digits only)",
    bn: "পরিমাণ পূর্ণ সংখ্যা হতে হবে (শুধু অঙ্ক)",
  },
  duplicate_sku: {
    en: "This SKU is in the file more than once for the same location",
    bn: "একই লোকেশনের জন্য এই SKU ফাইলে একাধিকবার আছে",
  },
  wrong_location: {
    en: "Location is missing or not one of your stock locations",
    bn: "লোকেশন দেওয়া নেই, অথবা এটি আপনার স্টক লোকেশনের মধ্যে নেই",
  },
  stock_not_tracked: {
    en: "Stock is not tracked for this product",
    bn: "এই পণ্যের স্টক হিসাব রাখা হয় না",
  },
  // Not written by an apply (issue 1726)
  stock_changed: {
    en: "The stock changed after the preview",
    bn: "প্রিভিউ দেখার পর এই স্টক বদলে গেছে",
  },
  stock_busy: {
    en: "Someone else was changing this stock",
    bn: "তখন অন্য কেউ এই স্টক পরিবর্তন করছিলেন",
  },
  write_failed: {
    en: "The update stopped before this row was saved",
    bn: "এই সারি সেভ হওয়ার আগেই আপডেট থেমে গেছে",
  },
};

/** Why a row was rejected, in staff words; an unknown code still shows in both languages. */
export function problemText(problem: string): Text {
  return PROBLEMS[problem] ?? { en: "This row cannot be used", bn: "এই সারিটি ব্যবহার করা যাবে না" };
}

/** "+3" / "−2": how the counted quantity differs from what the system has. */
export function difference(c: Pick<CountChange, "from" | "to">): string {
  const d = c.to - c.from;
  return d > 0 ? `+${d}` : `−${Math.abs(d)}`;
}

/** Only CSV is read. Staff who filled the Excel sheet save it as CSV first. */
export function isCsvFile(name: string): boolean {
  return /\.csv$/i.test(name.trim());
}

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * A count sheet of only the changes that were not applied, to preview again (issue 1726). Rows
 * already applied stay out of it, so stock that was sold since then is not set back.
 */
export function remainingCsv(
  changes: Pick<CountChange, "line" | "sku" | "location" | "to">[],
  notApplied: CountResult["not_applied"],
): string {
  const left = new Set(notApplied.map((r) => r.line));
  const rows = changes
    .filter((c) => left.has(c.line))
    .map((c) => [c.sku, c.location, String(c.to)].map(csvCell).join(","));
  return ["sku,location,quantity", ...rows].join("\n") + "\n";
}
