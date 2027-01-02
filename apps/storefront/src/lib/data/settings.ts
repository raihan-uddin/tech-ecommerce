import "server-only";
import type { PaymentMark } from "@technova/clients/settings";
import type { Locale } from "next-intl";
import { unstable_cache } from "next/cache";
import { lastGood } from "./last-good.ts";
import { SAFETY_REVALIDATE_SECONDS, storeGet } from "./store.ts";
import { tags } from "./tags.ts";
import { outOfStockMode, type OutOfStockMode } from "../catalog/listing.ts";
import { isMedusaUnavailable } from "../unavailable.ts";

// Business details from admin settings (issue 367): GET /store/settings/business, shape =
// docs/architecture/data-model.md §2.8 `business`, wrapped as { business } (lead, 3 Dec).
// Typed stub until the backend publishes its shared zod schema; switch to that when it lands.
// No contact detail is ever hard-coded in the storefront: missing values hide their block.

export type L10n = { en?: string; bn?: string };

export interface AddressLines {
  street?: string;
  building?: string;
  floor?: string;
  shop?: string;
  area?: string;
  city?: string;
  postcode?: string;
}

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export interface OpeningHours {
  day: Weekday;
  /** "10:00" (24 h). */
  open?: string;
  close?: string;
  closed?: boolean;
}

export interface BusinessSettings {
  trading_name?: L10n;
  legal_name?: string;
  short_name?: string;
  tagline?: L10n;
  /**
   * The footer's about paragraph (Figma 3:204), written by the shop in admin; read with
   * `footerAbout`. Blank when seeded, and absent from settings saved before the field existed.
   */
  about?: L10n;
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
  social?: {
    facebook?: string;
    youtube?: string;
    instagram?: string;
    tiktok?: string;
    linkedin?: string;
  };
  legal?: { trade_licence?: string; tin?: string; bin?: string; dbid?: string };
  support?: {
    hours?: string;
    return_policy_summary?: L10n;
    /** The return period in days (admin Support); null = no number. Not shown while returns are parked. */
    return_period_days?: number | null;
    /** Where the free site survey is offered; blank = no area. */
    survey_area?: L10n;
  };
  /**
   * Service highlights for the footer and the home trust strip, editable by the store (claims
   * such as "Official warranty"). Admin saves up to 4 short claims as `{ en, bn }` (settings
   * schema); `ServiceHighlight` is the shape of the storefront's default copy.
   * `kind: "installation"` items show only when the client's installation flag is on.
   */
  highlights?: (ServiceHighlight | L10n)[];
}

export interface ServiceHighlight {
  kind?:
    | "delivery"
    | "freeDelivery"
    | "warranty"
    | "genuine"
    | "warrantySupport"
    | "returns"
    | "installation"
    | "survey"
    | "support";
  title: L10n;
  text?: L10n;
}

/** Business settings, or null when the route is missing (404). Throws when Medusa is down. */
export async function readBusinessSettings(): Promise<BusinessSettings | null> {
  const res = await storeGet<{ business: BusinessSettings }>("/store/settings/business", {
    tags: [tags.settings],
  });
  return res?.business ?? null;
}

/**
 * The store's business settings, or null when the route is missing (404, until issue 367 lands) or
 * Medusa is down: the shell then hides contact blocks instead of failing the page.
 */
export async function getBusinessSettings(): Promise<BusinessSettings | null> {
  try {
    return await readBusinessSettings();
  } catch (err) {
    if (isMedusaUnavailable(err)) return null;
    throw err;
  }
}

/**
 * Store rules the storefront shows (modules-and-apis §1.6 `GET /store/settings/storefront`).
 * Typed stub until the backend publishes the key: delivery fees are editable in admin (HANDOFF §2:
 * ৳60 inside Dhaka, ৳120 outside, pickup free), so they are never hard-coded here.
 */
export interface StorefrontSettings {
  /** Fees in taka; `pickup` is the showroom pickup fee (0 = free). */
  delivery?: {
    inside_dhaka?: number;
    outside_dhaka?: number;
    pickup?: number;
    /**
     * Home delivery is free for a cart of at least this many taka (issue 964; checkout waives the
     * fee). null = the shop has no free delivery: nothing on the storefront mentions it.
     */
    free_over?: number | null;
  };
  /** GA4 measurement id from admin Integrations (#549); null when not set. Public by nature. */
  analytics?: {
    ga4_measurement_id?: string | null;
    /** Meta pixel id from admin Integrations (issue 558); null when not set. Public by nature. */
    meta_pixel_id?: string | null;
    /** A Conversions API token is saved (never the token itself): the relay may be called. */
    meta_server_events?: boolean;
  };
  /**
   * Where category and brand pages put sold-out products (issue 817); read with
   * `outOfStockMode`. Absent = `last`.
   */
  listing?: { out_of_stock?: string };
  /** Notify me and Request this product switches (issue 323); read with `demandFlags`. */
  demand?: { notify_me?: boolean; product_requests?: boolean };
  /** VAT from admin Settings → Tax (issue 627); read with `vatNote`. */
  tax?: { vat_rate_pct?: number; prices_include_tax?: boolean };
  /**
   * Theme & Layout as published in admin (issue 353), or null. Do not read it from here: use
   * `getPublishedTheme` (its own `theme` cache tag, issue 1454) or `currentTheme`.
   */
  theme?: unknown;
  /**
   * The footer's "We accept" marks (issue 945): the online methods the checkout offers now, worked
   * out by the backend from the gateways switched on in admin. Empty = cash on delivery and pay
   * at showroom only. A name this storefront has no mark for is left out (`knownMarks`).
   */
  payment_marks?: string[];
  /** Name of the card gateway switched on, for "secured by …"; null when the shop takes no cards. */
  payment_gateway?: string | null;
  /** Search Console and Bing verification tokens (issue 526); read with `verificationMeta`. */
  seo_verification?: { google?: string; bing?: string };
  /** Crawler ids the shop blocks in robots.txt (issue 520); see `@technova/clients/robots`. */
  robots?: { blocked?: string[] };
  /** Title and description templates per page type (issue 514); read with `seoTemplateText`. */
  seo_templates?: unknown;
  /** Home banners from admin (issue 1081); read with `effectiveHomeBanners`. */
  home_banners?: unknown;
  /** Campaign pages from admin (issues 243, 244); read with `toCampaigns`. */
  campaign_pages?: unknown;
  /** Shop by need tiles from admin (issue 1271); read with `shopByNeedTiles`. */
  shop_by_need?: unknown;
}

export type { PaymentMark };

/** Storefront settings, or null when the route is missing or Medusa is down (fees are hidden). */
export async function getStorefrontSettings(): Promise<StorefrontSettings | null> {
  try {
    const res = await storeGet<{ storefront: StorefrontSettings }>("/store/settings/storefront", {
      tags: [tags.settings],
    });
    return res?.storefront ?? null;
  } catch (err) {
    if (isMedusaUnavailable(err)) return null;
    throw err;
  }
}

/** Where category and brand pages put sold-out products (issue 817); `last` when unknown. */
export async function getOutOfStockMode(): Promise<OutOfStockMode> {
  return outOfStockMode((await getStorefrontSettings())?.listing);
}

/**
 * The published Theme & Layout value (`storefront.theme`, issue 353), or null for the look the
 * shop was built with. Cached under its own `theme` tag (issue 1454): a publish drops it served
 * stale while it refreshes, so pages are never re-rendered on the shopper's request, while
 * `settings` (delivery, payments, business details) still expires at once. A failed read is not
 * cached and gives null.
 */
const cachedPublishedTheme = unstable_cache(
  async (): Promise<unknown> => {
    const res = await storeGet<{ storefront: StorefrontSettings }>("/store/settings/storefront", {
      noStore: true,
    });
    return res?.storefront?.theme ?? null;
  },
  ["published-theme"],
  { tags: [tags.theme, tags.themeSwitches], revalidate: SAFETY_REVALIDATE_SECONDS },
);

/** Throws when Medusa is down and nothing was read before. */
export const readPublishedTheme = () => lastGood("published-theme", cachedPublishedTheme);

export async function getPublishedTheme(): Promise<unknown> {
  try {
    return await readPublishedTheme();
  } catch (err) {
    if (isMedusaUnavailable(err)) return null;
    throw err;
  }
}

/** The value for `locale`, falling back to English (Bangla text is optional). */
export function pickL10n(value: L10n | undefined, locale: Locale): string | undefined {
  return (locale === "bn" ? value?.bn : undefined) || value?.en || undefined;
}

/**
 * The value for `locale` only, with no English fallback: for optional lines such as the tagline,
 * which are hidden on /bn when the Bangla text is empty instead of showing English (issue 763).
 */
export function ownL10n(value: L10n | undefined, locale: Locale): string | undefined {
  return (locale === "bn" ? value?.bn : value?.en)?.trim() || undefined;
}

/**
 * The footer's about paragraph in `locale`: the shop's about text, or its tagline until it writes
 * one. Each in its own language only: a text missing in Bangla never shows the English one.
 */
export function footerAbout(
  settings: Pick<BusinessSettings, "about" | "tagline"> | null,
  locale: Locale,
): string | undefined {
  return ownL10n(settings?.about, locale) ?? ownL10n(settings?.tagline, locale);
}

/**
 * One-line address in `locale`: shop, floor, building, street, area, city. Falls back to the
 * English address when the Bangla one is missing or has no lines.
 */
export function addressLine(settings: BusinessSettings, locale: Locale): string | undefined {
  const line = (a: AddressLines | undefined) =>
    [a?.shop, a?.floor, a?.building, a?.street, a?.area, a?.city]
      .filter((p) => p?.trim())
      .join(", ");
  return (locale === "bn" && line(settings.address?.bn)) || line(settings.address?.en) || undefined;
}
