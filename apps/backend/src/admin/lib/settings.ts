import type { MyPermissions } from "./permissions";

// Business settings screen (#367). Shape = data-model §2.8 `business` as the storefront reads it
// (apps/storefront/src/lib/data/settings.ts), plus `highlights`. The server validates with its
// zod schema; these checks only flag obvious typos before saving.

export type L10n = { en?: string; bn?: string };
export type AddressLines = {
  street?: string;
  building?: string;
  floor?: string;
  shop?: string;
  area?: string;
  city?: string;
  postcode?: string;
};
export type Weekday = "sat" | "sun" | "mon" | "tue" | "wed" | "thu" | "fri";
export type OpeningHours = { day: Weekday; open?: string; close?: string; closed?: boolean };
export type Highlight = {
  kind?: "delivery" | "warranty" | "installation" | "support";
  title: L10n;
  text?: L10n;
};
export type BusinessSettings = {
  trading_name?: L10n;
  legal_name?: string;
  short_name?: string;
  tagline?: L10n;
  hotline?: string;
  phones?: { label: string; number: string }[];
  whatsapp?: string;
  emails?: { info?: string; sales?: string; support?: string };
  domain?: string;
  address?: {
    en?: AddressLines;
    bn?: AddressLines;
    country?: string;
    lat?: number;
    lng?: number;
    maps_url?: string;
  };
  opening_hours?: OpeningHours[];
  holiday_note?: L10n;
  social?: Partial<Record<"facebook" | "youtube" | "instagram" | "tiktok" | "linkedin", string>>;
  legal?: { trade_licence?: string; tin?: string; bin?: string; dbid?: string };
  support?: { hours?: string; return_policy_summary?: L10n };
  highlights?: Highlight[];
};
export type TaxSettings = { vat_rate_pct: number; prices_include_tax: boolean };

/** Bangladesh week order (the weekend is Friday). */
export const WEEK: Weekday[] = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"];

/** Always seven rows, in week order, keeping what is saved. */
export function fullWeek(hours: OpeningHours[] | undefined): OpeningHours[] {
  return WEEK.map((day) => hours?.find((h) => h.day === day) ?? { day, closed: false });
}

/** Sets a value at a dotted path, copying objects on the way (for form state). */
export function setPath<T extends object>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const current = (obj as Record<string, unknown>)[head!];
  return {
    ...obj,
    [head!]: rest.length
      ? setPath((current as object) ?? {}, rest.join("."), value)
      : value === ""
        ? undefined
        : value,
  } as T;
}

const BD_MOBILE = /^(?:\+?88)?01[3-9]\d{8}$/;
const BD_PHONE = /^(?:\+?88)?0\d{6,10}$/; // landlines and mobiles, e.g. 02-9123456
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DIGITS = (s: string) => s.replace(/[\s-]/g, "");

function isUrl(s: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(s).protocol);
  } catch {
    return false;
  }
}

/** Field path → message, for values that are filled in but look wrong. */
export function businessErrors(b: BusinessSettings): Record<string, string> {
  const e: Record<string, string> = {};
  const phone = (path: string, v: string | undefined, mobile = false) => {
    if (v && !(mobile ? BD_MOBILE : BD_PHONE).test(DIGITS(v))) {
      e[path] = mobile ? "Use a BD mobile number: 01XXXXXXXXX" : "Use a BD phone number";
    }
  };
  phone("hotline", b.hotline);
  phone("whatsapp", b.whatsapp, true);
  b.phones?.forEach((p, i) => phone(`phones.${i}.number`, p.number));
  for (const k of ["info", "sales", "support"] as const) {
    const v = b.emails?.[k];
    if (v && !EMAIL.test(v)) e[`emails.${k}`] = "Enter a valid email";
  }
  for (const [k, v] of Object.entries(b.social ?? {})) {
    if (v && !isUrl(v)) e[`social.${k}`] = "Enter a full link starting with https://";
  }
  if (b.address?.maps_url && !isUrl(b.address.maps_url))
    e["address.maps_url"] = "Enter a full link";
  if (b.domain && /^https?:|\//.test(b.domain)) e.domain = "Domain only, e.g. tmebd.com";
  const { lat, lng } = b.address ?? {};
  if (lat !== undefined && (Number.isNaN(lat) || Math.abs(lat) > 90)) e["address.lat"] = "Latitude";
  if (lng !== undefined && (Number.isNaN(lng) || Math.abs(lng) > 180))
    e["address.lng"] = "Longitude";
  b.opening_hours?.forEach((h, i) => {
    if (!h.closed && h.open && h.close && h.open >= h.close) {
      e[`opening_hours.${i}`] = "Closing time must be after opening time";
    }
  });
  return e;
}

export function taxErrors(t: TaxSettings): Record<string, string> {
  return Number.isFinite(t.vat_rate_pct) && t.vat_rate_pct >= 0 && t.vat_rate_pct <= 100
    ? {}
    : { vat_rate_pct: "Enter a rate from 0 to 100" };
}

/** Which parts of the screen the signed-in role sees and may change (the server enforces). */
export function settingsAccess(me: MyPermissions | undefined) {
  const has = (k: string) => !!me?.permissions.includes(k);
  return {
    view: has("settings.view"),
    edit: has("settings.edit"),
    // VAT is Owner-only (lead brief, 3 Dec); Developer has settings.edit but not tax.
    tax: me?.role === "owner",
    integrations: has("integrations.keys.view_status"),
    integrationsEdit: has("integrations.keys.edit"),
  };
}

export type IntegrationField = {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  value: string | null; // secrets arrive masked (••••1234)
};

/**
 * Body for POST /admin/integrations/:slug: changed fields only. A secret left blank is not sent,
 * so the stored key is kept (the masked value is never sent back).
 */
export function integrationBody(fields: IntegrationField[], edits: Record<string, string>) {
  const values: Record<string, string> = {};
  for (const f of fields) {
    if (!(f.key in edits)) continue;
    const v = edits[f.key]!.trim();
    if (f.secret && v === "") continue;
    if (!f.secret && v === (f.value ?? "")) continue;
    values[f.key] = v;
  }
  return Object.keys(values).length ? { values } : null;
}
