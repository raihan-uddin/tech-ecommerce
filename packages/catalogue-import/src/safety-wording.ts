/**
 * Safety promises a shop must not make about a door lock, bracket or exit button (#1874): that it
 * is for fire doors, that it opens in a fire or gives a safe or emergency exit, or the trade words
 * fail-safe and fail-secure. What a lock does in a power cut is said in plain words ("The lock
 * opens when the power is cut"), and only when the maker says so: this cannot know that, so it
 * lets the sentence through and the person who approves the text checks it. The package builder
 * reads it from the `lock_fail_mode` attribute, whose values (`fail_safe`) this does not match.
 *
 * Keep it narrow: a fire-resistant cable, a fireproof cabinet, an exit sign light, an SOS button
 * and "flame-retardant" are fine.
 */

/** Between two words: nothing, a space, or any hyphen or dash (PDFs use the odd ones). */
const GAP = "[-\\s\\u2010-\\u2015\\u2212]{0,3}";
/** Up to `n` characters of the same sentence, spec or line. */
const near = (n: number) => `[^.;।\\n]{0,${n}}`;
/** A sign or a light for an exit is a product, not a promise. */
const NOT_A_SIGN = `(?!${GAP}(?:signs?|signage|lights?|lamps?)\\b)`;
const NOT_A_SIGN_BN = `(?!${GAP}(?:সাইন|লাইট|বাতি|ল্যাম্প))`;
const FIREPROOF = `\\bfire${GAP}(?:rated|proof|resistant)\\b`;
const NOT_A_CABLE = `(?!${near(20)}\\b(?:cables?|wires?|cabinets?|safes?|box(?:es)?)\\b)`;
const FIREPROOF_BN = `(?:ফায়ার${GAP}(?:রেটেড|প্রুফ)|(?:অগ্নি|আগুন)${GAP}(?:রোধী|রোধক|প্রতিরোধী|নিরোধক))`;
const DOOR_BN = "(?:দরজা|ডোর|লক)";
const URGENT_BN = "(?:জরুরি|জরুরী|ইমারজেন্সি|ইমার্জেন্সি)";
const OPENS_BN = "(?:খুলে\\s+(?:যা|দেয়|দেবে)|খুলবে|খোলে|আনলক|রিলিজ)";

const SAFETY_WORDING = new RegExp(
  [
    `\\bfail${GAP}(?:safe|secure)\\b`,
    `\\bfire${GAP}(?:exit|escape|door)s?\\b${NOT_A_SIGN}`,
    // "fire and metal doors", "metal, fire or glass doors"
    `\\bfire(?:,| and| or)${near(30)}\\bdoors\\b`,
    `\\b(?:escape|evacuation)${GAP}routes?\\b${NOT_A_SIGN}`,
    `\\b(?:safe|emergency)${GAP}(?:emergency${GAP})?(?:door${GAP})?(?:exit|escape|egress|release|evacuation)s?\\b${NOT_A_SIGN}`,
    // Fire-rated, with a door in the same sentence, or as the word for a lock or bracket.
    `${FIREPROOF}(?=${near(40)}\\bdoors?\\b)${NOT_A_CABLE}`,
    `(?<=\\bdoors?\\b${near(40)})${FIREPROOF}${NOT_A_CABLE}`,
    `${FIREPROOF}(?=\\s+(?:\\w+\\s+){0,2}(?:locks?|brackets?|strikes?)\\b)${NOT_A_CABLE}`,
    // "Fast release in an emergency", "Unlocks when the fire alarm goes off"
    `\\b(?:opens|unlocks|releases?)\\b${near(60)}\\b(?:in|during|on|if|when|for|by|or)\\s+(?:case\\s+of\\s+)?(?:an?\\s+|the\\s+)?(?:fire|emergenc(?:y|ies))\\b`,
    // "The door can open in an emergency", "In a fire the door unlocks"
    `\\b(?:doors?|locks?)\\b${near(20)}\\b(?:open|unlock|release)\\b${near(20)}\\b(?:in|during|on|if|when|for)\\s+(?:case\\s+of\\s+)?(?:an?\\s+|the\\s+)?(?:fire|emergenc(?:y|ies))\\b`,
    `\\b(?:fire|emergenc(?:y|ies))\\b${near(40)}\\b(?:doors?|locks?)\\s+(?:\\w+\\s+)?(?:opens|unlocks|releases)\\b`,
    `ফে(?:ই)?ল${GAP}(?:সেফ|সেইফ|সিকিউর)`,
    `ফায়ার${GAP}(?:ডোর|দরজা|এক্সিট)${NOT_A_SIGN_BN}`,
    `${FIREPROOF_BN}(?=${near(40)}${DOOR_BN})`,
    `(?<=${DOOR_BN}${near(40)})${FIREPROOF_BN}`,
    `(?:${URGENT_BN}|নিরাপদ)\\s+(?:এক্সিট|বহির্গমন|নির্গমন|প্রস্থান)${NOT_A_SIGN_BN}`,
    `(?:আগুন|অগ্নিকাণ্ড|ফায়ার\\s+অ্যালার্ম)${near(40)}${OPENS_BN}`,
    `${URGENT_BN}${near(40)}${DOOR_BN}${near(20)}${OPENS_BN}`,
    `(?:${URGENT_BN}${near(20)}|নিরাপদে\\s+)(?:বের\\s+হ|বেরিয়ে|বেরো)`,
  ]
    .join("|")
    .normalize("NFC"),
  "gi",
);

/** Invisible characters that would split a word: zero-width ones and the soft hyphen. */
const INVISIBLE = /\u00ad|\u200b|\u200c|\u200d|\ufeff/g;

/** Every safety promise in `text` as written there, each once whatever its capitals. */
export function safetyWordings(text: string): string[] {
  const found = text.normalize("NFC").replace(INVISIBLE, "").match(SAFETY_WORDING) ?? [];
  return [...new Map(found.map((w) => [w.toLowerCase(), w])).values()];
}

/** What to tell the person whose text is refused, or null when `text` makes no safety promise. */
export function safetyProblem(field: string, text: string): string | null {
  const words = safetyWordings(text);
  if (!words.length) return null;
  return `${field} says ${words.map((w) => `"${w}"`).join(", ")}. Take out the words about fire doors, emergency exits or fail-safe. Say what the lock does in a power cut only if the maker states it (#1874)`;
}
