// Stock count upload (#318): display rules only. The server reads the sheet, works out the diff
// and applies it (POST /admin/stock-count/preview and /apply); nothing is decided here.

import type { Text } from "./i18n";

export type CountChange = {
  line: number;
  sku: string;
  title: string;
  /** What staff read; rows are matched by `location_id` (two locations can have one name). */
  location: string;
  location_id: string;
  from: number;
  to: number;
};
/** One product at one location. */
type Place = { sku: string; location_id: string };
export type CountIssue = { line: number; sku: string; problem: string; value: string };
export type CountPreview = {
  locations: string[];
  /** The IDs of the locations the shop does not sell from. */
  not_sold: string[];
  counted: number;
  changes: CountChange[];
  unchanged: number;
  /** The rows behind `unchanged`: the stock already is the counted number. */
  correct: Place[];
  issues: CountIssue[];
  token: string;
};
export type NotApplied = Place & { line: number; location: string; problem: string };
export type CountResult = {
  batch_id: string | null;
  updated: number;
  unchanged: number;
  issues: CountIssue[];
  /** Previewed changes that were not written, or may not have been (issue 1726). */
  not_applied: NotApplied[];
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
  too_large: {
    en: "Quantity can be 1,000,000 at most",
    bn: "পরিমাণ সর্বোচ্চ 10,00,000 হতে পারে",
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
    en: "The stock changed after the preview: count it again",
    bn: "প্রিভিউ দেখার পর এই স্টক বদলে গেছে: আবার গুনুন",
  },
  stock_busy: {
    en: "Someone else was changing this stock",
    bn: "তখন অন্য কেউ এই স্টক পরিবর্তন করছিলেন",
  },
  write_failed: {
    en: "The update stopped before this row was saved",
    bn: "এই সারি সেভ হওয়ার আগেই আপডেট থেমে গেছে",
  },
  maybe_applied: {
    en: "This row may have been updated: check its stock and count it again",
    bn: "এই সারিটি হয়তো আপডেট হয়েছে: এর স্টক দেখুন এবং আবার গুনুন",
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

/** On every preview and in the confirm box (issue 1726): a count sets the stock, it does not add. */
export const COUNT_WARNING: Text = {
  en: "Stock is set to the counted number. If a product was sold or received after you counted it, count it again or remove its row.",
  bn: "স্টক হবে গোনা সংখ্যাটাই। গোনার পর কোনো পণ্য বিক্রি হলে বা এলে সেটি আবার গুনুন, অথবা তার সারিটি বাদ দিন।",
};

/** An apply that failed or timed out, or a second click: the server may have saved some rows. */
export const APPLY_FAILED: Text = {
  en: "Some rows may already be saved. Check the Activity log before you upload again.",
  bn: "কিছু সারি হয়তো আগেই সেভ হয়ে গেছে। আবার আপলোড করার আগে অ্যাক্টিভিটি লগ দেখুন।",
};

/** The change would put more in stock than the system has now. */
export const raisesStock = (c: Pick<CountChange, "from" | "to">) => c.to > c.from;

/** When customers see the counted stock: never at a location the shop does not sell from. */
export function websiteText(p: Pick<CountPreview, "changes" | "not_sold">): Text {
  const hidden = p.changes.filter((c) => p.not_sold.includes(c.location_id)).length;
  if (!hidden) {
    return {
      en: "The website shows the new stock right away.",
      bn: "ওয়েবসাইটে সাথে সাথে নতুন স্টক দেখাবে।",
    };
  }
  if (hidden === p.changes.length) {
    return {
      en: "The website does not change: the shop does not sell from this stock.",
      bn: "ওয়েবসাইটে কিছু বদলাবে না: দোকান এই স্টক থেকে বিক্রি করে না।",
    };
  }
  return {
    en: "The website shows the new stock right away, except at locations marked “Not sold in the shop”.",
    bn: "ওয়েবসাইটে সাথে সাথে নতুন স্টক দেখাবে, তবে “দোকানে বিক্রি হয় না” লেখা লোকেশনের স্টক দেখাবে না।",
  };
}

/** The stock moved, or may have been written: the counted number cannot be used again. */
export const countAgain = (r: NotApplied) =>
  r.problem === "stock_changed" || r.problem === "maybe_applied";

/**
 * The previewed changes to preview again after an apply (issue 1726). Rows already applied stay
 * out: applying them again would set stock sold since then back to the counted number. So do the
 * rows to count again (`countAgain`), for the same reason.
 */
export function remaining(changes: CountChange[], notApplied: NotApplied[]): CountChange[] {
  const left = new Set(notApplied.filter((r) => !countAgain(r)).map((r) => r.line));
  return changes.filter((c) => left.has(c.line));
}

/** These changes as a count sheet of their own; the location by ID. */
export function countCsv(changes: Pick<CountChange, "sku" | "location_id" | "to">[]): string {
  const rows = changes.map((c) => [c.sku, c.location_id, String(c.to)].map(csvCell).join(","));
  return ["sku,location,quantity", ...rows].join("\n") + "\n";
}

const rowKey = (r: Place) => JSON.stringify([r.sku, r.location_id]);

/**
 * The rows whose stock moved between their first preview and a new one: the counted number is too
 * old. Stock that now equals the counted number may be this count, saved by an apply that timed
 * out: `maybe_applied`.
 */
export function movedSince(
  first: CountChange[],
  now: Pick<CountPreview, "changes" | "correct">,
): NotApplied[] {
  const from = new Map(now.changes.map((c) => [rowKey(c), c.from]));
  const correct = new Set(now.correct.map(rowKey));
  return first
    .filter((c) => from.get(rowKey(c)) !== c.from)
    .map(({ line, sku, location, location_id }) => ({
      line,
      sku,
      location,
      location_id,
      problem: correct.has(rowKey({ sku, location_id })) ? "maybe_applied" : "stock_changed",
    }));
}

/**
 * The "count again" list after a new count: products it settled (written, or found already correct)
 * leave the list, and rows it could not use join it once each.
 */
export function recountAfter(
  list: NotApplied[],
  settled: Place[],
  notApplied: NotApplied[],
): NotApplied[] {
  const again = notApplied.filter(countAgain);
  const left = new Set(notApplied.map(rowKey));
  const gone = new Set([...settled.map(rowKey).filter((k) => !left.has(k)), ...again.map(rowKey)]);
  return [...list.filter((r) => !gone.has(rowKey(r))), ...again];
}
