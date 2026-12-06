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

// Showrooms for the store locator (issue 932). Today's public data is the one shop in business
// settings (the same address, phone and hours as the footer). The list helpers also work when a
// later source returns several outlets. Nothing here is a stock count, a rating or a map embed.

export interface Outlet {
  /** Latin slug from the English area, else the English city. The same in every locale. */
  slug: string;
  /** Trading name in `locale`, else the legal name. Empty when settings have neither. */
  name: string;
  /** English trading or legal name, for LocalBusiness JSON-LD. */
  nameEn: string;
  /** One-line address in `locale` (Bangla falls back to English). */
  address: string;
  /** English one-line address, for JSON-LD. */
  addressEn: string;
  /** City in `locale`, when that address names one. */
  city?: string;
  /** English city, for JSON-LD. */
  cityEn?: string;
  postcode?: string;
  country?: string;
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
  lat?: number;
  lng?: number;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SCHEMA_DAY: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};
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

/** `base`, then `base-2`, `base-3`, … so two outlets in one city stay distinct. */
export function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  const root = base || "showroom";
  if (!taken.has(root)) return root;
  let n = 2;
  while (taken.has(`${root}-${n}`)) n += 1;
  return `${root}-${n}`;
}

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

function httpUrl(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v && /^https?:\/\//i.test(v) ? v : undefined;
}

function finite(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function cityOf(lines: AddressLines | undefined): string | undefined {
  const city = lines?.city?.trim();
  return city || undefined;
}

/** English area, else English city, else "showroom". */
export function slugFromAddress(
  lines: AddressLines | undefined,
  taken: ReadonlySet<string>,
): string {
  const base = slugify(lines?.area ?? "") || slugify(lines?.city ?? "") || "showroom";
  return uniqueSlug(base, taken);
}

/**
 * The shop's showroom, or none when this locale has no address (Bangla falls back to English;
 * English does not fall back to Bangla). One outlet today.
 */
export function outletsFromSettings(settings: BusinessSettings | null, locale: Locale): Outlet[] {
  if (!settings) return [];
  const address = addressLine(settings, locale);
  if (!address) return [];
  const en = settings.address?.en;
  const localLines = locale === "bn" ? settings.address?.bn : en;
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
  const lat = finite(settings.address?.lat);
  const lng = finite(settings.address?.lng);
  const name = (pickL10n(settings.trading_name, locale) || settings.legal_name || "").trim();
  const nameEn = (settings.trading_name?.en || settings.legal_name || "").trim();
  return [
    {
      slug: slugFromAddress(en, new Set()),
      name,
      nameEn,
      address,
      addressEn: addressLine(settings, "en") ?? "",
      ...(cityOf(localLines) ? { city: cityOf(localLines) } : {}),
      ...(cityOf(en) ? { cityEn: cityOf(en) } : {}),
      ...(en?.postcode?.trim() ? { postcode: en.postcode.trim() } : {}),
      ...(settings.address?.country?.trim() ? { country: settings.address.country.trim() } : {}),
      ...(hotline ? { phone: hotline } : {}),
      phones,
      ...(email ? { email } : {}),
      ...(whatsapp ? { whatsapp } : {}),
      ...(httpUrl(settings.address?.maps_url)
        ? { mapsUrl: httpUrl(settings.address?.maps_url) }
        : {}),
      hours: settings.opening_hours ?? [],
      ...(ownL10n(settings.holiday_note, locale)
        ? { holidayNote: ownL10n(settings.holiday_note, locale) }
        : {}),
      ...(ownL10n(settings.tagline, locale) ? { tagline: ownL10n(settings.tagline, locale) } : {}),
      ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}),
    },
  ];
}

export function readParam(raw: string | string[] | undefined, max = 80): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Cities that actually appear, in first-seen order. Blank cities are left out. */
export function cityCounts(outlets: readonly Outlet[]): { city: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const outlet of outlets) {
    const city = outlet.city?.trim();
    if (!city) continue;
    counts.set(city, (counts.get(city) ?? 0) + 1);
  }
  return [...counts.entries()].map(([city, count]) => ({ city, count }));
}

/**
 * The requested city when an outlet uses that name (case-insensitive), else "" so an unknown
 * city is not an empty trap.
 */
export function appliedCity(outlets: readonly Outlet[], requested: string): string {
  if (!requested) return "";
  const key = requested.toLowerCase();
  return cityCounts(outlets).find((c) => c.city.toLowerCase() === key)?.city ?? "";
}

/** Case-insensitive city equality and a substring match on name, address and city. */
export function filterOutlets(outlets: readonly Outlet[], q: string, city: string): Outlet[] {
  const query = q.trim().toLowerCase();
  const cityKey = city.trim().toLowerCase();
  return outlets.filter((outlet) => {
    if (cityKey && (outlet.city ?? "").toLowerCase() !== cityKey) return false;
    if (!query) return true;
    return `${outlet.name} ${outlet.address} ${outlet.city ?? ""}`.toLowerCase().includes(query);
  });
}

/** Search and city chips are for several outlets. One city needs no city chips. */
export function locatorControls(outlets: readonly Outlet[]): { search: boolean; cities: boolean } {
  return {
    search: outlets.length > 1,
    cities: outlets.length > 1 && cityCounts(outlets).length > 1,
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

/**
 * ElectronicsStore JSON-LD from one outlet. English name and address, so the record matches the
 * contact page. Omitted when there is no English name. No rating, review or empty hours list.
 */
export function showroomJsonLd(outlet: Outlet, url: string): Record<string, unknown> | undefined {
  if (!outlet.nameEn.trim()) return undefined;
  const hours = outlet.hours
    .filter((h) => !h.closed && h.open && h.close)
    .map((h) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: `https://schema.org/${SCHEMA_DAY[h.day]}`,
      opens: h.open,
      closes: h.close,
    }));
  return {
    "@context": "https://schema.org",
    "@type": "ElectronicsStore",
    name: outlet.nameEn,
    url,
    ...(outlet.phone ? { telephone: outlet.phone } : {}),
    ...(outlet.email ? { email: outlet.email } : {}),
    ...(outlet.mapsUrl ? { hasMap: outlet.mapsUrl } : {}),
    ...(outlet.addressEn
      ? {
          address: {
            "@type": "PostalAddress",
            streetAddress: outlet.addressEn,
            ...(outlet.cityEn ? { addressLocality: outlet.cityEn } : {}),
            ...(outlet.postcode ? { postalCode: outlet.postcode } : {}),
            addressCountry: outlet.country ?? "BD",
          },
        }
      : {}),
    ...(outlet.lat !== undefined && outlet.lng !== undefined
      ? { geo: { "@type": "GeoCoordinates", latitude: outlet.lat, longitude: outlet.lng } }
      : {}),
    ...(hours.length ? { openingHoursSpecification: hours } : {}),
  };
}
