// Matching typed text to upazila / thana names (issue 1297): the same key for the usual ways a
// name is spelt, in English or Bangla, so "kotowali", "Kotwali", "কোতয়ালী" and "কোতোয়ালী" meet.

export interface AreaChoice {
  /** Stored value (the English name). */
  value: string;
  /** Name in the page's language. */
  label: string;
  /** The name in the other language, also matched while typing. */
  alt?: string;
}

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";

/** Pairs applied in order; each turns a spelling variant into one form. */
const VARIANTS: [RegExp, string][] = [
  // Bangla: ড় / ঢ় (written with or without the nukta) read as র (লবণচরা / লবনচড়া).
  [/ড়|ড়/g, "র"],
  [/ঢ়|ঢ়/g, "র"],
  // Long and short vowels, and the ো that is often left out (কোতোয়ালী / কোতয়ালী).
  [/ী/g, "ি"],
  [/ূ/g, "ু"],
  [/ঈ/g, "ই"],
  [/ঊ/g, "উ"],
  [/ো/g, ""],
  // Letters people swap: ণ/ন, শ/ষ/স, ৎ/ত, ঙ্গ/ংগ; the chandrabindu is often left out.
  [/ণ/g, "ন"],
  [/[শষ]/g, "স"],
  [/ৎ/g, "ত"],
  [/ঙ্গ/g, "ংগ"],
  [/ঁ/g, ""],
  // English: Sreemangal / Srimangal, Kotowali / Kotwali, Phulpur / Fulpur.
  [/ee/g, "i"],
  [/oo/g, "u"],
  [/ow/g, "w"],
  [/ph/g, "f"],
  // Doubled letters (Mollahat / Molahat, Bazaar / Bazar).
  [/(\p{L})\1+/gu, "$1"],
];

/**
 * A matching key for a place name: lower case, Bangla digits as Latin, no spaces or punctuation,
 * and the common spelling variants above folded together.
 */
export function normalizeArea(text: string): string {
  let key = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)))
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  for (const [from, to] of VARIANTS) key = key.replace(from, to);
  return key;
}

const keys = (o: AreaChoice) => [o.label, o.value, o.alt ?? ""].map(normalizeArea);

/** The options whose English or Bangla name contains the typed text, in list order. */
export function filterAreas<T extends AreaChoice>(options: readonly T[], typed: string): T[] {
  const q = normalizeArea(typed);
  if (!q) return [...options];
  return options.filter((o) => keys(o).some((k) => k.includes(q)));
}

/** The option the typed text names exactly (after normalising), if any. */
export function exactArea<T extends AreaChoice>(
  options: readonly T[],
  typed: string,
): T | undefined {
  const q = normalizeArea(typed);
  if (!q) return undefined;
  return options.find((o) => keys(o).some((k) => k === q));
}
