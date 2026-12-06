import type { Locale } from "next-intl";
import {
  addressLine,
  ownL10n,
  pickL10n,
  type AddressLines,
  type BusinessSettings,
  type OpeningHours,
  type Weekday,
} from "./data/settings.ts";
import { whatsappHref } from "./home-sections.ts";
import { openingHoursRows } from "./opening-hours.ts";

// The showroom for the store locator (issue 932): the one shop in business settings (the same
// address, phone and hours as the footer). Nothing here is a stock count, a rating or a map embed.

export interface Outlet {
  /** Latin slug from the English area, else the English city. The same in every locale. */
  slug: string;
  /** Trading name in `locale`, else the legal name. Empty when settings have neither. */
  name: string;
  /** One-line address in `locale` (Bangla falls back to English). */
  address: string;
  /** Hotline, when set. */
  phone?: string;
  /** Other published numbers, excluding a duplicate of the hotline. */
  phones: { label: string; number: string }[];
  email?: string;
  /** `https://wa.me/…` when the WhatsApp number is usable. */
  whatsapp?: string;
  /** http(s) map link from settings. */
  mapsUrl?: string;
  hours: OpeningHours[];
  /** Holiday note in this locale only (no English fallback). */
  holidayNote?: string;
  /** Tagline in this locale only (no English fallback). */
  tagline?: string;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WEEKDAY: Record<string, Weekday> = {
  Sun: "sun",
  Mon: "mon",
  Tue: "tue",
  Wed: "wed",
  Thu: "thu",
  Fri: "fri",
  Sat: "sat",
};

export function isStoreSlug(slug: string): boolean {
  return SLUG.test(slug);
}

/** Latin slug: marks stripped, anything else becomes a hyphen. Empty when nothing Latin remains. */
export function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

function httpUrl(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v && /^https?:\/\//i.test(v) ? v : undefined;
}

/** English area, else English city, else "showroom". */
export function slugFromAddress(lines: AddressLines | undefined): string {
  return slugify(lines?.area ?? "") || slugify(lines?.city ?? "") || "showroom";
}

/**
 * The shop's showroom, or none when this locale has no address (Bangla falls back to English;
 * English does not fall back to Bangla).
 */
export function showroomFromSettings(
  settings: BusinessSettings | null,
  locale: Locale,
): Outlet | undefined {
  if (!settings) return undefined;
  const address = addressLine(settings, locale);
  if (!address) return undefined;
  const hotline = settings.hotline?.trim() || undefined;
  const phones = (settings.phones ?? []).flatMap((p) => {
    const number = p.number?.trim();
    if (!number) return [];
    if (hotline && digits(number) === digits(hotline)) return [];
    return [{ label: p.label?.trim() ?? "", number }];
  });
  const email =
    settings.emails?.support?.trim() ||
    settings.emails?.info?.trim() ||
    settings.emails?.sales?.trim() ||
    undefined;
  const whatsapp = whatsappHref(settings.whatsapp) ?? undefined;
  const mapsUrl = httpUrl(settings.address?.maps_url);
  const holidayNote = ownL10n(settings.holiday_note, locale);
  const tagline = ownL10n(settings.tagline, locale);
  return {
    slug: slugFromAddress(settings.address?.en),
    name: (pickL10n(settings.trading_name, locale) || settings.legal_name || "").trim(),
    address,
    ...(hotline ? { phone: hotline } : {}),
    phones,
    ...(email ? { email } : {}),
    ...(whatsapp ? { whatsapp } : {}),
    ...(mapsUrl ? { mapsUrl } : {}),
    hours: settings.opening_hours ?? [],
    ...(holidayNote ? { holidayNote } : {}),
    ...(tagline ? { tagline } : {}),
  };
}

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

/** Compact hours line: "Sat–Thu 10:00–20:00 · Fri Closed". Empty when nothing was published. */
export function hoursSummary(
  hours: readonly OpeningHours[],
  dayLabel: (day: Weekday) => string,
  closedLabel: string,
): string | undefined {
  const rows = openingHoursRows(hours);
  if (!rows.length) return undefined;
  return rows
    .map((row) => {
      const label =
        row.from === row.to ? dayLabel(row.from) : `${dayLabel(row.from)}–${dayLabel(row.to)}`;
      return row.closed ? `${label} ${closedLabel}` : `${label} ${row.open}–${row.close}`;
    })
    .join(" · ");
}

export function telHref(phone: string): string {
  return `tel:${phone.trim().replace(/[^\d+]/g, "")}`;
}
