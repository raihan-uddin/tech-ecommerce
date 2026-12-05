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
