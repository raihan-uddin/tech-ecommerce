/**
 * How Bangla text is made searchable (issue 1714; ADR 0007): the same rules for the words the
 * backend indexes and for the query the storefront sends to the index. Pure functions, no
 * dependencies and no `import.meta`: the backend's Jest loads this file.
 *
 * Meilisearch does not know that "৪" is "4". A number of a Bangla name cannot be indexed in Latin
 * digits, because English queries ("4 port switch") would then rank by it. So numbers go to Bangla
 * digits on both sides, and one-way synonyms (৪ → 4) let the query match English titles too.
 */

/** Sizes above 128 that the catalogue's names use: storage, resolution, cable length, VA and W. */
const SIZES = [
  200, 240, 256, 280, 300, 305, 350, 400, 450, 500, 512, 530, 600, 650, 750, 850, 1000, 1024, 1080,
  1200, 1300, 1500, 1600, 1900, 2000, 2160, 3000,
];
const NUMBERS = new Set([...Array.from({ length: 129 }, (_, n) => n), ...SIZES].map(String));

/** A number on its own: not part of "4MP", "2.8", "DS-7104" or "16টি". */
const NUMBER = /(?<![\p{L}\p{M}\p{N}.-])\d+(?![\p{L}\p{M}\p{N}.-])/gu;
const BEFORE_BANGLA = new RegExp(`${NUMBER.source}(?=\\s+\\p{Script=Bengali})`, "gu");
/** Zero-width (non-)joiners: some keyboards type them inside a word, others do not. */
const JOINERS = /[\u200c\u200d]/g;

const banglaDigits = (n: string) => n.replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]!);

/** Bangla number → the Latin one. Never the reverse: an English query must not reach Bangla text. */
export const BANGLA_NUMBER_SYNONYMS: Readonly<Record<string, string[]>> = Object.fromEntries(
  [...NUMBERS].map((n) => [banglaDigits(n), [n]]),
);

/**
 * The Bangla words of a Bangla name, the only part of it that is searched. Its Latin words ("4MP",
 * a model) are left out: the English title has them, and Meilisearch ranks by a word's place
 * whatever field it is in, so a second copy would move products in English searches.
 */
export function banglaWords(title: string): string | undefined {
  return title
    .replace(JOINERS, "")
    .replace(NUMBER, banglaDigits)
    .match(/\p{Script=Bengali}+/gu)
    ?.join(" ");
}

/**
 * The query as the index is asked: unchanged without a Bangla letter; else without joiners, and
 * with a number before a Bangla word in Bangla digits. Any other number stays as typed, because
 * it finds the start of an English word or its unit ("ক্যামেরা 4" and "4 MP ক্যামেরা" find "4MP")
 * and a synonym would not. So does a number without a synonym: English titles would be lost.
 */
export function banglaQuery(q: string): string {
  if (!/\p{Script=Bengali}/u.test(q)) return q;
  return q
    .replace(JOINERS, "")
    .replace(BEFORE_BANGLA, (n) => (NUMBERS.has(n) ? banglaDigits(n) : n));
}
