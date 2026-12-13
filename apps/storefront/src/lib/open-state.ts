import type { OpeningHours, Weekday } from "./data/settings.ts";

// Pure (no server-only imports): also used by client components.

const WEEKDAY: Record<string, Weekday> = {
  Sun: "sun",
  Mon: "mon",
  Tue: "tue",
  Wed: "wed",
  Thu: "thu",
  Fri: "fri",
  Sat: "sat",
};

export type OpenState = { kind: "open"; close: string } | { kind: "closed" } | { kind: "unknown" };

function clockMinutes(hour: string, minute: string): number | undefined {
  let h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return undefined;
  if (h === 24 && m === 0) h = 0;
  if (h > 23 || m > 59) return undefined;
  return h * 60 + m;
}

function hmMinutes(value: string | undefined): number | undefined {
  const match = /^(\d{2}):(\d{2})/.exec(value ?? "");
  return match ? clockMinutes(match[1]!, match[2]!) : undefined;
}

/** The weekday and minutes since midnight at `now` in `timeZone`; undefined for a bad zone. */
function clockNow(now: Date, timeZone: string): { day: Weekday; minutes: number } | undefined {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    return undefined;
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  const day = WEEKDAY[part("weekday")?.slice(0, 3) ?? ""];
  const minutes = clockMinutes(part("hour") ?? "", part("minute") ?? "");
  return day && minutes !== undefined ? { day, minutes } : undefined;
}

/**
 * Open or closed from the published hours, in `timeZone` (Bangladesh by default).
 * A day with no row, or a close time that is not after the open time, is unknown.
 * `close` is the stored 24-hour string ("20:00"), not a rewritten "8 PM".
 */
export function openState(
  hours: readonly OpeningHours[],
  now: Date,
  timeZone = "Asia/Dhaka",
): OpenState {
  const at = clockNow(now, timeZone);
  if (!at) return { kind: "unknown" };
  const row = hours.find((h) => h.day === at.day);
  if (!row || (!row.closed && !(row.open && row.close))) return { kind: "unknown" };
  if (row.closed) return { kind: "closed" };
  const open = hmMinutes(row.open);
  const close = hmMinutes(row.close);
  if (open === undefined || close === undefined || close <= open) return { kind: "unknown" };
  if (at.minutes >= open && at.minutes < close) return { kind: "open", close: row.close! };
  return { kind: "closed" };
}

const ORDER: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export type TodayLine =
  | { kind: "hours"; day: Weekday; open: string; close: string }
  | { kind: "closed"; next?: { day: Weekday; open: string } };

/**
 * What to say about today: its hours, or that it is closed and when the shop next opens (the
 * next day with opening times, looking a week ahead). Undefined when today has no row.
 */
export function todayLine(
  hours: readonly OpeningHours[],
  now: Date,
  timeZone = "Asia/Dhaka",
): TodayLine | undefined {
  const at = clockNow(now, timeZone);
  if (!at) return undefined;
  const opens = (d: Weekday) => {
    const row = hours.find((h) => h.day === d);
    return row && !row.closed && row.open && row.close
      ? { open: row.open, close: row.close }
      : null;
  };
  if (!hours.some((h) => h.day === at.day)) return undefined;
  const today = opens(at.day);
  if (today) return { kind: "hours", day: at.day, ...today };
  const start = ORDER.indexOf(at.day);
  for (let i = 1; i <= 7; i++) {
    const day = ORDER[(start + i) % 7]!;
    const next = opens(day);
    if (next) return { kind: "closed", next: { day, open: next.open } };
  }
  return { kind: "closed" };
}
