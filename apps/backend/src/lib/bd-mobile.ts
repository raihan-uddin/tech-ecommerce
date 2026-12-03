// Bangladesh mobile numbers, stored as 11 digits "01XXXXXXXXX".
// Same logic as packages/ui/src/phone.ts (the storefront helper): that package is ESM + React, so
// the backend keeps this copy. A unit test (__tests__/bd-mobile.unit.spec.ts) fails if they drift.

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";

/** Operator prefixes 013–019 (GP, Banglalink, Robi/Airtel, Teletalk). */
export const BD_MOBILE_PATTERN = /^01[3-9]\d{8}$/;

/** Bangla digits to Latin, nothing else changed. */
export function toLatinDigits(s: string): string {
  return s.replace(/[০-৯]/g, (c) => String(BN_DIGITS.indexOf(c)));
}

/**
 * Normalise user input to "01XXXXXXXXX", or null if it cannot be a BD mobile
 * number. Use on blur / submit; the backend validates again.
 */
export function normalizeBdMobile(input: string): string | null {
  // zero-width space / non-joiner / joiner (U+200B-U+200D) come from copy-paste
  let s = toLatinDigits(input)
    .replace(/\u200B|\u200C|\u200D/g, "")
    .replace(/[\s\-().]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  if (s.startsWith("880")) s = s.slice(3);
  else if (s.startsWith("0088")) s = s.slice(5);
  if (/^1\d{9}$/.test(s)) s = `0${s}`;
  return BD_MOBILE_PATTERN.test(s) ? s : null;
}
