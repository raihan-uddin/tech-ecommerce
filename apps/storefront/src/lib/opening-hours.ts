import type { OpeningHours, Weekday } from "./data/settings.ts";

/** Bangladesh week order, as the admin form lists the days (the weekend is Friday). */
const WEEK: readonly Weekday[] = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"];

export interface OpeningHoursRow {
  /** First and last day of the run; the same day for a single day. */
  from: Weekday;
  to: Weekday;
  closed: boolean;
  /** "10:00" (24 h); both set when the row is not closed. */
  open?: string;
  close?: string;
}

/**
 * Opening hours as compact rows: days in week order, and a run of neighbouring days with the
 * same hours becomes one row ("Sat–Thu 10:00–20:00", "Fri Closed"). Days the shop did not fill
 * in (neither closed nor both times) are left out, and they end a run.
 */
export function openingHoursRows(hours: readonly OpeningHours[]): OpeningHoursRow[] {
  const rows: OpeningHoursRow[] = [];
  let last = -2;
  WEEK.forEach((day, i) => {
    const h = hours.find((x) => x.day === day);
    if (!h || (!h.closed && !(h.open && h.close))) return;
    const row: OpeningHoursRow = h.closed
      ? { from: day, to: day, closed: true }
      : { from: day, to: day, closed: false, open: h.open!, close: h.close! };
    const prev = rows.at(-1);
    if (
      prev &&
      last === i - 1 &&
      prev.closed === row.closed &&
      prev.open === row.open &&
      prev.close === row.close
    ) {
      prev.to = day;
    } else {
      rows.push(row);
    }
    last = i;
  });
  return rows;
}

/** How many days a row covers (a run in week order; 7 = every day). */
export function rowDays(row: Pick<OpeningHoursRow, "from" | "to">): number {
  return WEEK.indexOf(row.to) - WEEK.indexOf(row.from) + 1;
}

const clockFormats: Record<"en" | "bn", Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat("en-BD", clockOptions()),
  // Bangla wording, Latin digits (owner decision, HANDOFF §2).
  bn: new Intl.DateTimeFormat("bn-BD-u-nu-latn", clockOptions()),
};

function clockOptions(): Intl.DateTimeFormatOptions {
  return { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" };
}

/** "20:00" -> "8:00 PM". The stored text comes back unchanged when it is not a clock time. */
export function formatClock(value: string, locale: "en" | "bn"): string {
  const m = /^(\d{2}):(\d{2})/.exec(value);
  if (!m) return value;
  const h = Number(m[1]) % 24;
  const min = Number(m[2]);
  if (min > 59) return value;
  return clockFormats[locale].format(new Date(Date.UTC(2000, 0, 1, h, min)));
}
