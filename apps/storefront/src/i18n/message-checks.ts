// Checks shared by test/messages.test.ts (the shared catalogues) and the per-client override
// layer (issue 1069). Node and tests only: nothing here is imported by app code.

export type MessageTree = { [key: string]: string | MessageTree };

export function flatten(tree: MessageTree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else for (const [kk, vv] of flatten(v, key)) out.set(kk, vv);
  }
  return out;
}

export const placeholders = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();

// Text pasted from Bijoy/SutonnyMJ arrives as Latin look-alikes ("Avgvi †`k" = আমার দেশ) instead of
// U+0980-U+09FF. Best effort: cp1252 glyphs Bijoy uses for vowel signs (© ® × · ° allowed), or a
// string with no Bangla at all that has Bijoy's ASCII letters (` \ | ~ ^) inside words.
const bijoySymbols = /[\u0080-¨ª-­¯±-¶¸-ÖØ-ÿŒœŠšŸƒˆ˜†‡‰‹›]/u;
export const looksLikeBijoy = (s: string) =>
  bijoySymbols.test(s) || (!/[ঀ-৿]/u.test(s) && /\w[`\\|~^]|[`\\|~^]\w/.test(s));

// next-intl formats numbers and dates for "bn" with Bangla digits unless the latn format is named.
export const nonLatnFormat = /\{\s*\w+\s*,\s*(?:number|date|time)\s*(?:\}|,(?!\s*latn\s*\}))/;
export const pluralPound = /\b(?:plural|selectordinal)\b[^]*#/;

/** One client's sparse override files, by locale: only the keys being changed. */
export type MessageOverrides = { [locale: string]: unknown };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function flattenOverride(
  tree: unknown,
  locale: string,
  problems: string[],
  prefix = "",
): Map<string, string> {
  const out = new Map<string, string>();
  if (!isObject(tree)) {
    problems.push(`${locale}: ${prefix || "(file)"}: must be a string or an object of strings`);
    return out;
  }
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else for (const [kk, vv] of flattenOverride(v, locale, problems, key)) out.set(kk, vv);
  }
  return out;
}

const unique = (list: (string | undefined)[]) => [...new Set(list)].sort().join(", ") || "(none)";
/** ICU argument names and rich-text tag names: what the calling code passes to the message. */
const argumentsOf = (s: string) => unique(placeholders(s));
const tagsOf = (s: string) => unique([...s.matchAll(/<(\w+)>/g)].map((m) => m[1]));

/**
 * Problems in one client's message overrides, checked against the shared catalogues (the single
 * source of keys). Empty array = valid. Rules:
 * - every override key is a message (leaf) key of the shared catalogue;
 * - the value is not empty and keeps the shared value's ICU arguments and rich-text tags;
 * - a key overridden in one locale is overridden in every locale, so the locales cannot drift;
 * - Bangla values follow the shared rules: Latin digits, latn number/date formats, NFC Unicode.
 */
export function overrideProblems(
  overrides: MessageOverrides,
  shared: Record<string, MessageTree>,
): string[] {
  const problems: string[] = [];
  const flat = new Map<string, Map<string, string>>();
  for (const [locale, tree] of Object.entries(overrides)) {
    const base = shared[locale];
    if (!base) {
      problems.push(`${locale}: no shared catalogue for this locale`);
      continue;
    }
    const baseMap = flatten(base);
    const map = flattenOverride(tree, locale, problems);
    flat.set(locale, map);
    for (const [key, value] of map) {
      const at = `${locale}: ${key}`;
      const sharedValue = baseMap.get(key);
      if (sharedValue === undefined) {
        problems.push(`${at}: not a message key of the shared catalogue`);
        continue;
      }
      if (value.trim() === "") problems.push(`${at}: empty`);
      if (argumentsOf(value) !== argumentsOf(sharedValue)) {
        problems.push(
          `${at}: placeholders are ${argumentsOf(value)}, the shared message has ${argumentsOf(sharedValue)}`,
        );
      }
      if (tagsOf(value) !== tagsOf(sharedValue)) {
        problems.push(
          `${at}: tags are ${tagsOf(value)}, the shared message has ${tagsOf(sharedValue)}`,
        );
      }
      if (locale === "bn") {
        if (/[০-৯]/.test(value)) problems.push(`${at}: use Latin digits`);
        if (pluralPound.test(value)) problems.push(`${at}: use {count, number, latn} instead of #`);
        if (nonLatnFormat.test(value)) problems.push(`${at}: add the latn format`);
        if (value !== value.normalize("NFC")) problems.push(`${at}: not Unicode NFC`);
        if (looksLikeBijoy(value)) problems.push(`${at}: Bijoy/ANSI text, retype in Unicode`);
      }
    }
  }
  for (const locale of Object.keys(shared)) {
    for (const [other, map] of flat) {
      for (const key of map.keys()) {
        if (other !== locale && !flat.get(locale)?.has(key)) {
          problems.push(`${locale}: ${key}: overridden in ${other} but not in ${locale}`);
        }
      }
    }
  }
  return problems.sort();
}
