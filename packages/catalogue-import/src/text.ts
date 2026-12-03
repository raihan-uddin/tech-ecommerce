const FRACTIONS: Record<string, string> = { "¼": " 1-4 ", "½": " 1-2 ", "¾": " 3-4 " };

/** Lowercase, hyphenated, ASCII-only URL slug (technical-seo-spec §2). */
export function slugify(input: string): string {
  return input
    .replace(/[¼½¾]/g, (c) => FRACTIONS[c] ?? " ")
    .replace(/(\d)\s*(["”″]|''|’’)/g, "$1 inch ")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

/** Upper-case, single-spaced form used to match words (hyphens and punctuation become spaces). */
export function wordForm(input: string): string {
  return ` ${input
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()} `;
}

/** Letters and digits only, upper-case: compares model numbers that differ in punctuation. */
export function compactForm(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Trim and collapse whitespace; keeps the staff-typed text otherwise unchanged. */
export function cleanName(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}
