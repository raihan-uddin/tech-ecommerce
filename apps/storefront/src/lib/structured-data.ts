import type { Locale } from "next-intl";
import { localeUrl } from "../i18n/alternates.ts";
import { addressLine, type BusinessSettings } from "./data/settings.ts";

// Home page JSON-LD (technical-seo-spec §4, #263): Organization and WebSite.
// Contact details come from admin settings (#367) only; missing ones are left out.

/** The shop's tax numbers as the footer shows them (issue 366): TIN, and BIN (the VAT registration). */
function taxIds(s: BusinessSettings | null) {
  const taxID = s?.legal?.tin?.trim();
  const vatID = s?.legal?.bin?.trim();
  return { ...(taxID ? { taxID } : {}), ...(vatID ? { vatID } : {}) };
}

export function organizationJsonLd({
  name,
  origin,
  logo,
  settings,
}: {
  name: string;
  origin: string;
  /** Absolute logo URL. */
  logo: string;
  settings: BusinessSettings | null;
}) {
  const sameAs = Object.values(settings?.social ?? {}).filter((u): u is string => !!u);
  const email = settings?.emails?.support ?? settings?.emails?.info;
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name,
    url: origin,
    logo,
    ...(settings?.legal_name ? { legalName: settings.legal_name } : {}),
    ...taxIds(settings),
    ...(settings?.hotline || email
      ? {
          contactPoint: {
            "@type": "ContactPoint",
            contactType: "customer service",
            ...(settings?.hotline ? { telephone: settings.hotline } : {}),
            ...(email ? { email } : {}),
          },
        }
      : {}),
    ...(sameAs.length ? { sameAs } : {}),
  };
}

/**
 * FAQPage for the /faq page (#527). Google requires every question and answer to be visible on
 * the page, which the accordion guarantees (all answers are in the HTML). `answerHtml` may use
 * only the tags Google allows (p, ul, ol, li, strong, em, a, br, h1-h6).
 */
export function faqPageJsonLd(items: { question: string; answerHtml: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((i) => ({
      "@type": "Question",
      name: i.question,
      acceptedAnswer: { "@type": "Answer", text: i.answerHtml },
    })),
  };
}

/**
 * WebSite with the site name (Google's site-name source). No SearchAction: Google retired the
 * sitelinks search box, and #263 asks not to promise one.
 */
export function websiteJsonLd({ name, home }: { name: string; home: string }) {
  return { "@context": "https://schema.org", "@type": "WebSite", name, url: home };
}

export interface BreadcrumbItem {
  name: string;
  /** Locale-free site path, e.g. "/" or "/cctv-camera/ip-camera". */
  path: string;
}

/**
 * Shared BreadcrumbList JSON-LD builder (technical-seo-spec §4, issue 852 / #263).
 * Used across category, product, brand, brands index, and showroom pages.
 */
export function breadcrumbListJsonLd(
  crumbs: readonly BreadcrumbItem[],
  locale: Locale,
  origin: string,
) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.name,
      item: localeUrl(c.path, locale, origin),
    })),
  };
}

/**
 * ItemList JSON-LD of the rows a listing page shows (technical-seo-spec §4, issues 146, 164).
 * `from` is the rank of the first row in the whole list, so page 2 of 20 starts at 21, and
 * `total` is the length of the whole list: schema.org's `numberOfItems` is "for the entire list"
 * when a page describes only part of it. An empty listing has no ItemList (null).
 */
export function itemListJsonLd(
  rows: readonly { path: string; title: string }[],
  from: number,
  total: number,
  locale: Locale,
  origin: string,
) {
  if (!rows.length) return null;
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    numberOfItems: total,
    itemListElement: rows.map((row, i) => ({
      "@type": "ListItem",
      position: from + i,
      url: localeUrl(row.path, locale, origin),
      name: row.title,
    })),
  };
}

const DAY: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

const nonEmpty = (v: string | null | undefined) => (v && v.trim() ? v.trim() : undefined);

/**
 * Schema trading name for `locale` (issue 1304, follow-up to #1278):
 * - `/bn`: `trading_name.bn` if set, else `trading_name.en`, else `fallbackName` (`site.name`).
 * - English: `trading_name.en` if set, else `fallbackName`.
 */
export function businessName(
  s: Pick<BusinessSettings, "trading_name"> | null | undefined,
  fallbackName: string,
  locale: Locale = "en",
): string {
  if (locale === "bn") {
    return nonEmpty(s?.trading_name?.bn) ?? nonEmpty(s?.trading_name?.en) ?? fallbackName;
  }
  return nonEmpty(s?.trading_name?.en) ?? fallbackName;
}

/**
 * Showroom and contact pages: LocalBusiness (ElectronicsStore), technical-seo-spec §4. The one
 * place this record is built. `fallbackName` is the shop's display name. Both the name and the
 * address follow `locale` (issues 1278, 1304: Bangla on /bn when set, English otherwise), so the
 * schema and the visible page say the same thing.
 */
export function localBusiness(
  s: BusinessSettings,
  url: string,
  fallbackName: string,
  locale: Locale = "en",
) {
  // The Bangla address only when it has lines (addressLine falls back to English otherwise).
  const bn = s.address?.bn;
  const bnLines = locale === "bn" && !!bn && !!addressLine({ address: { bn } }, "bn");
  const a = bnLines ? bn : s.address?.en;
  // Search engines reject empty strings and null coordinates (issue 247): a field with no real
  // value is left out, never written as "" or null.
  const text = (v: string | null | undefined) => (v && v.trim() ? v : undefined);
  const street = text(addressLine(s, locale));
  const city = text(a?.city);
  const postcode = text(a?.postcode);
  const country = text(s.address?.country);
  const lat = s.address?.lat;
  const lng = s.address?.lng;
  const hours = (s.opening_hours ?? [])
    .filter((h) => !h.closed && h.open && h.close && DAY[h.day])
    .map((h) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: `https://schema.org/${DAY[h.day]}`,
      opens: h.open,
      closes: h.close,
    }));
  return {
    "@context": "https://schema.org",
    "@type": "ElectronicsStore",
    name: businessName(s, fallbackName, locale),
    url,
    ...(text(s.hotline) ? { telephone: s.hotline } : {}),
    ...(text(s.emails?.info) ? { email: s.emails?.info } : {}),
    ...taxIds(s),
    ...(street || city || postcode || country
      ? {
          address: {
            "@type": "PostalAddress",
            ...(street ? { streetAddress: street } : {}),
            ...(city ? { addressLocality: city } : {}),
            ...(postcode ? { postalCode: postcode } : {}),
            ...(country ? { addressCountry: country } : {}),
          },
        }
      : {}),
    ...(typeof lat === "number" &&
    Number.isFinite(lat) &&
    typeof lng === "number" &&
    Number.isFinite(lng)
      ? { geo: { "@type": "GeoCoordinates", latitude: lat, longitude: lng } }
      : {}),
    ...(hours.length ? { openingHoursSpecification: hours } : {}),
  };
}
