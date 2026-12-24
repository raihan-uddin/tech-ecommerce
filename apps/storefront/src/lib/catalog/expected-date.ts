import { dhakaToday } from "../demand.ts";

// "Expected around {date}" (issue 319): the backend sends `expected_date` (`YYYY-MM-DD`) on a
// sold-out product or variant while a restock is expected. The search document keeps a date that
// has passed until the nightly reindex, and a cached page keeps whatever it was rendered with, so
// the storefront compares the date with today itself, on the server and again in the browser.

/** The date as sent, when it is a real calendar date `YYYY-MM-DD`. */
export function expectedDateOf(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const d = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(raw) ? raw : undefined;
}

/**
 * Whether the promise still stands: the date is today or later in Bangladesh (the backend's own
 * rule, `expected_date >= today`). The day itself still shows; the day after, nothing does.
 */
export function isExpected(date: string, now = new Date()): boolean {
  return date >= dhakaToday(now);
}

/** "5 January": Bangla month names on bn, Latin digits on both (as every date on the site). */
export function expectedDay(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}
