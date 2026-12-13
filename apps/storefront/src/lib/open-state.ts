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
    return { kind: "unknown" };
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  const day = WEEKDAY[part("weekday")?.slice(0, 3) ?? ""];
  const minutes = clockMinutes(part("hour") ?? "", part("minute") ?? "");
  if (!day || minutes === undefined) return { kind: "unknown" };
  const row = hours.find((h) => h.day === day);
  if (!row || (!row.closed && !(row.open && row.close))) return { kind: "unknown" };
  if (row.closed) return { kind: "closed" };
  const open = hmMinutes(row.open);
  const close = hmMinutes(row.close);
  if (open === undefined || close === undefined || close <= open) return { kind: "unknown" };
  if (minutes >= open && minutes < close) return { kind: "open", close: row.close! };
  return { kind: "closed" };
}
