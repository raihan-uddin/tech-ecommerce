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
import { formatHours, openingHoursRows } from "./opening-hours.ts";
export { openState, type OpenState } from "./open-state.ts";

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

/**
 * Compact hours line: "Sat–Thu 10:00 AM – 8:00 PM · Fri Closed". Empty when nothing was
 * published.
 */
export function hoursSummary(
  hours: readonly OpeningHours[],
  dayLabel: (day: Weekday) => string,
  closedLabel: string,
  locale: string,
): string | undefined {
  const rows = openingHoursRows(hours);
  if (!rows.length) return undefined;
  return rows
    .map((row) => {
      const label =
        row.from === row.to ? dayLabel(row.from) : `${dayLabel(row.from)}–${dayLabel(row.to)}`;
      return row.closed
        ? `${label} ${closedLabel}`
        : `${label} ${formatHours(row.open!, row.close!, locale)}`;
    })
    .join(" · ");
}

export function telHref(phone: string): string {
  return `tel:${phone.trim().replace(/[^\d+]/g, "")}`;
}
