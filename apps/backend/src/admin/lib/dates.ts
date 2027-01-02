import type { Lang } from "./i18n";

const MONTHS: Record<Lang, string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  bn: [
    "জানুয়ারি",
    "ফেব্রুয়ারি",
    "মার্চ",
    "এপ্রিল",
    "মে",
    "জুন",
    "জুলাই",
    "আগস্ট",
    "সেপ্টেম্বর",
    "অক্টোবর",
    "নভেম্বর",
    "ডিসেম্বর",
  ],
};

/** The short English month name in `text` in বাংলা: "3 Dec 2026" to "3 ডিসেম্বর 2026". */
export const bnMonth = (text: string) =>
  text.replace(/[A-Z][a-z]{2}/, (m) => MONTHS.bn[MONTHS.en.indexOf(m)] ?? m);

function dhakaParts(iso: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Dhaka",
  }).formatToParts(new Date(iso));
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** Date only, in Dhaka time, Latin digits: "3 Dec 2026" / "3 ডিসেম্বর 2026". */
export function shortDay(iso: string, lang: Lang = "en"): string {
  const p = dhakaParts(iso);
  return `${Number(p.day)} ${MONTHS[lang][Number(p.month) - 1]} ${p.year}`;
}

/** Date and time for staff screens, in Dhaka time: "3 Dec 2026, 14:05" / "3 ডিসেম্বর 2026, 14:05". */
export function shortDate(iso: string, lang: Lang = "en"): string {
  const p = dhakaParts(iso);
  return `${shortDay(iso, lang)}, ${p.hour}:${p.minute}`;
}

/** As `shortDate`, to the second: "3 Dec 2026, 14:05:09". */
export const exactDate = (iso: string, lang: Lang = "en"): string =>
  `${shortDate(iso, lang)}:${dhakaParts(iso).second}`;
