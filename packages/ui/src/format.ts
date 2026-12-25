// BDT, number and date formatting for EN and বাংলা (#55). Shared by the storefront and the
// admin extensions. Owner decision (HANDOFF §2, 3 Dec 2026): Latin digits on both locales.
// The ৳ sign needs no markup: the token font stack ("Inter", "Hind Siliguri") renders it in
// Hind Siliguri because Inter has no glyph for it.

export type Locale = "en" | "bn";

export const TAKA = "৳";

// en-IN gives Bangladeshi lakh/crore grouping (1,25,000 / 1,00,00,000) with Latin digits.
const numberFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** Whole number with BD grouping: 125000 -> "1,25,000". Identical on EN and বাংলা pages. */
export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

/**
 * BDT price, no decimals: 125000 -> "৳1,25,000". Identical on EN and বাংলা pages (Latin digits).
 * Medusa v2 amounts are in taka (major units).
 */
export function formatPrice(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  return `${sign}${TAKA}${formatNumber(Math.abs(Math.round(amount)))}`;
}

/**
 * For staff money texts (refunds, payments to settle): like `formatPrice`, with the paisa when
 * there are any: 100.5 -> "৳100.50". Customer prices stay whole taka (`formatPrice`).
 */
export function formatPriceExact(amount: number): string {
  const paisa = Math.round(Math.abs(amount) * 100);
  const rest = paisa % 100;
  const sign = amount < 0 && paisa ? "-" : "";
  const whole = formatPrice((paisa - rest) / 100);
  return `${sign}${whole}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}

const dateLocales: Record<Locale, string> = {
  en: "en-BD",
  // Bangla month names, Latin digits.
  bn: "bn-BD-u-nu-latn",
};

/** Calendar date in Dhaka time, e.g. "December 10, 2026" (en-BD); Bangla month names on bn, Latin digits. */
export function formatDate(date: Date | string | number, locale: Locale = "en"): string {
  return new Intl.DateTimeFormat(dateLocales[locale], {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  }).format(new Date(date));
}
