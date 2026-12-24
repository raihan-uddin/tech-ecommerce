/**
 * Safety promises a shop must not make about a door lock, bracket or exit button (#1874): that it
 * is for fire doors, that it gives a safe or emergency exit, or the trade words fail-safe and
 * fail-secure. What a lock does in a power cut is said in plain words ("The lock opens when the
 * power is cut"), and only when the maker says so. The package builder reads it from the
 * `lock_fail_mode` attribute, whose values (`fail_safe`) this does not match.
 *
 * Keep it narrow: a cable's fire class, "flame-retardant" and "exit button" are fine.
 */
const SAFETY_WORDING = new RegExp(
  [
    String.raw`\bfail(?:s|ing)?[-\s]?(?:safe|secure)\b`,
    String.raw`\bfire[-\s]?(?:rated|proof|resistant)\b`,
    String.raw`\bfire[-\s](?:exit|escape|door)s?\b`,
    // "fire and metal doors", "metal, fire or glass doors"
    String.raw`\bfire(?:,| and| or)[^.;]{0,30}\bdoors?\b`,
    String.raw`\b(?:safe|emergency)\s+(?:emergency\s+)?(?:exit|escape|egress|release|evacuation)s?\b`,
    String.raw`\b(?:exit|escape|egress|release|unlock|open)\w*\b[^.;]{0,30}\bemergenc(?:y|ies)\b`,
    "ফে(?:ই)?ল[-\\s]?(?:সেফ|সিকিউর)",
    "ফায়ার[-\\s]?(?:ডোর|রেটেড|প্রুফ|এক্সিট)",
    "(?:অগ্নি|আগুন)[-\\s]?(?:রোধী|রোধক|প্রতিরোধী|নিরোধক)",
    "(?:জরুরি|জরুরী|নিরাপদ|ইমার্জেন্সি)\\s+(?:এক্সিট|বহির্গমন|নির্গমন|প্রস্থান)",
    "(?:জরুরি|জরুরী|নিরাপদে)[^।;]{0,30}(?:বের|খুলে)",
  ]
    .join("|")
    .normalize("NFC"),
  "i",
);

/** The first safety promise found in `text`, or null. */
export function safetyWording(text: string): string | null {
  return SAFETY_WORDING.exec(text.normalize("NFC"))?.[0] ?? null;
}
