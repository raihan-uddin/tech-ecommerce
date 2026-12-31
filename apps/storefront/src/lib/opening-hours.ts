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

/**
 * "10:00", "20:00" -> "10:00 AM – 8:00 PM": the one way the shop writes opening hours, on every
 * page (issue 2141). Structured data keeps the 24-hour times.
 */
export function formatHours(open: string, close: string, locale: string): string {
  const l = locale === "bn" ? "bn" : "en";
  return `${formatClock(open, l)} – ${formatClock(close, l)}`;
}

export interface ShowroomHoursRow extends OpeningHoursRow {
  /** Set on the first row of "every day except X": the one day that differs. */
  except?: Weekday;
}

/**
 * The rows for the home showroom card. When all seven days are published and exactly one day
 * differs while the other six share their hours, it is "every day except X" plus X's own row;
 * any other pattern is `openingHoursRows` (runs of neighbouring days).
 */
export function showroomHoursRows(hours: readonly OpeningHours[]): ShowroomHoursRow[] {
  const rows = openingHoursRows(hours);
  const days = WEEK.map((d) => hours.find((h) => h.day === d));
  if (days.every((h) => h && (h.closed || (h.open && h.close))) && rows.length >= 2) {
    const sig = (h: OpeningHours) => (h.closed ? "closed" : `${h.open}-${h.close}`);
    const groups = new Map<string, OpeningHours[]>();
    for (const h of days as OpeningHours[]) groups.set(sig(h), [...(groups.get(sig(h)) ?? []), h]);
    if (groups.size === 2) {
      const [odd] = [...groups.values()].filter((g) => g.length === 1);
      const rest = [...groups.values()].find((g) => g.length === 6);
      if (odd && rest) {
        const d = odd[0]!;
        const common = rest[0]!;
        const lone: ShowroomHoursRow = d.closed
          ? { from: d.day, to: d.day, closed: true }
          : { from: d.day, to: d.day, closed: false, open: d.open!, close: d.close! };
        const first: ShowroomHoursRow = common.closed
          ? { from: WEEK[0]!, to: WEEK[6]!, closed: true, except: d.day }
          : {
              from: WEEK[0]!,
              to: WEEK[6]!,
              closed: false,
              open: common.open!,
              close: common.close!,
              except: d.day,
            };
        return [first, lone];
      }
    }
  }
  return rows;
}
