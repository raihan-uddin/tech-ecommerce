/**
 * Safety promises a shop must not make about a door lock, bracket or exit button (#1874): that it
 * is for fire doors, that it opens in a fire or gives a safe or emergency exit, or the trade words
 * fail-safe and fail-secure. What a lock does in a power cut is said in plain words ("The lock
 * opens when the power is cut"), and only when the maker says so (`powerCutWordings`).
 * The package builder reads it from the `lock_fail_mode` attribute, whose values (`fail_safe`) this does not match.
 *
 * Shared by the catalogue import and the admin (#1881). No imports here: it goes into the admin's
 * bundle. No lookbehind either: Safari before 16.4 does not load a file that has one.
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
/** A break-glass button is a product too. */
const NOT_A_BUTTON = `(?!${GAP}(?:break|push|buttons?|switch(?:es)?|call)\\b)`;
const FIREPROOF = `\\bfire${GAP}(?:rated|proof|resistant)\\b`;
const NOT_A_CABLE = `(?!${near(20)}\\b(?:cables?|wires?|cabinets?|safes?|box(?:es)?)\\b)`;
const FIREPROOF_BN = `(?:ফায়ার${GAP}(?:রেটেড|প্রুফ)|(?:অগ্নি|আগুন)${GAP}(?:রোধী|রোধক|প্রতিরোধী|নিরোধক))`;
const DOOR_BN = "(?:দরজা|ডোর|লক)";
const URGENT_BN = "(?:জরুরি|জরুরী|ইমারজেন্সি|ইমার্জেন্সি)";
const OPENS_BN = "(?:খুলে\\s+(?:যা|দেয়|দেবে)|খুলবে|খোলে|আনলক|রিলিজ)";

/** A door earlier in the sentence. The group is the promise itself, which ends the match. */
const FIREPROOF_AFTER_DOOR = new RegExp(
  `\\bdoors?\\b${near(40)}?(${FIREPROOF})${NOT_A_CABLE}|${DOOR_BN}${near(40)}?(${FIREPROOF_BN})`.normalize(
    "NFC",
  ),
  "gi",
);

/**
 * Bangla words with "ডোর" or "লক" in them that are no door or lock: outdoor, indoor, block, locker…
 * "ইনডোর" only as a word of its own: "মেইনডোর" (main door) is a door.
 */
const NOT_A_DOOR = /(?:আউট|করি)ডোর|(?:^|[^\u0980-\u09ff])ইনডোর|্লক|লকার|লক্ষ|[চঝপফব]া?লক/g;

const SAFETY_WORDING = new RegExp(
  [
    `\\bfail(?:s|ing)?${GAP}(?:safe|secure)\\b`,
    `\\bfire${GAP}(?:exit|escape|door)s?\\b${NOT_A_SIGN}`,
    // "fire and metal doors", "metal, fire or glass doors"
    `\\bfire(?:,| and| or)${near(30)}\\bdoors\\b`,
    `\\b(?:escape|evacuation)${GAP}routes?\\b${NOT_A_SIGN}`,
    `\\b(?:safe|emergency|panic)${GAP}(?:emergency${GAP})?(?:door${GAP})?(?:exit|escape|egress|evacuation)s?\\b${NOT_A_SIGN}`,
    `\\b(?:safe|emergency)${GAP}(?:door${GAP})?releases?\\b${NOT_A_BUTTON}${NOT_A_SIGN}`,
    `\\b(?:exit|escape|egress)\\b${near(20)}\\b(?:in|during|for)\\s+(?:an?\\s+|the\\s+)?emergenc(?:y|ies)\\b`,
    // Next to the lock: a fire safe with a digital lock is another product.
    `\\bfire${GAP}safe\\s+(?:\\w+\\s+)?(?:locks?|doors?|brackets?)\\b`,
    // Fire-rated, with a door in the same sentence, or as the word for a lock or bracket.
    `${FIREPROOF}(?=${near(40)}\\bdoors?\\b)${NOT_A_CABLE}`,
    `${FIREPROOF}(?=\\s+(?:\\w+\\s+){0,2}(?:locks?|brackets?|strikes?)\\b)${NOT_A_CABLE}`,
    // "Fast release in an emergency", "Unlocks when the fire alarm goes off"
    `\\b(?:opens|unlocks|releases?)\\b${near(60)}\\b(?:in|during|on|if|when|for|by|or)\\s+(?:case\\s+of\\s+)?(?:an?\\s+|the\\s+)?(?:fire|emergenc(?:y|ies))\\b`,
    // "The door can open in an emergency", "In a fire the door unlocks"
    `\\b(?:doors?|locks?)\\b${near(20)}\\b(?:open|unlock|release)\\b${near(20)}\\b(?:in|during|on|if|when|for)\\s+(?:case\\s+of\\s+)?(?:an?\\s+|the\\s+)?(?:fire|emergenc(?:y|ies))\\b`,
    `\\b(?:fire|emergenc(?:y|ies))\\b${near(40)}\\b(?:doors?|locks?)\\s+(?:\\w+\\s+)?(?:opens|unlocks|releases)\\b`,
    `ফে(?:ই)?ল${GAP}(?:সেফ|সেইফ|সিকিউর)`,
    `ফায়ার${GAP}(?:ডোর|দরজা|এক্সিট)${NOT_A_SIGN_BN}`,
    `${FIREPROOF_BN}(?=${near(40)}${DOOR_BN})`,
    `(?:অগ্নি|আগুন)${GAP}নিরাপত্তা${near(10)}${DOOR_BN}`,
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

/** What a lock does without power, as a statement: true only when the maker says so. */
const POWER_OFF = `(?:power\\s+(?:cuts?|loss|failure|outage|(?:is\\s+|goes\\s+)?(?:cut|off|lost|out|removed)|fails)|without\\s+power|load${GAP}shedding)`;
const POWER_OFF_BN = `(?:(?:বিদ্যু(?:ৎ|ত)|পাওয়ার|কারেন্ট)\\s+(?:চলে\\s+)?(?:গেলে|কাটলে|না\\s+থাকলে|বন্ধ\\s+হলে)|লোডশেডিং(?:য়ে|য়ের\\s+সময়|(?:ের)?\\s+(?:হলে|সময়)))`;
/** "opens", "will open". */
const DOES = `(?:opens|unlocks|unlocked|releases|stays\\s+locked|will\\s+(?:not\\s+)?(?:open|unlock|release|stay\\s+locked))`;
const POWER_CUT_WORDING = new RegExp(
  [
    `\\b${DOES}\\b${near(30)}\\b${POWER_OFF}\\b`,
    `\\b${POWER_OFF}\\b${near(30)}\\b(?:doors?|locks?|it)\\s+(?:\\w+\\s+)?${DOES}\\b`,
    `\\blocks\\s+(?:open|unlock|release)\\b${near(20)}\\b${POWER_OFF}\\b`,
    `\\bconstant\\s+power\\b${near(20)}\\block(?:ed)?\\b`,
    // Not "কোনো লক … আবার কোনোটি" or "খুলে যাবে, নাকি": general advice and a question.
    `${POWER_OFF_BN}(?!${near(40)}(?:কোনো|নাকি|না\\s+বন্ধ))${near(30)}(?:খুলে\\s+যা(?:য়|বে)|খোলা\\s+থাক|আনলক|লক\\s+(?:হয়েই?\\s+)?থাক)`,
  ]
    .join("|")
    .normalize("NFC"),
  "gi",
);

/** "whether the door opens": that asks, it does not promise. */
const WHETHER = new RegExp(`\\bwhether\\b${near(40)}\\b${DOES}\\b`, "gi");

/** What `words` find in `text`, as written there, without reading what `skip` matches. */
const matches = (text: string, words: RegExp[], skip: RegExp): string[] => {
  const shown = text.normalize("NFC").replace(INVISIBLE, "");
  // The end of a sentence before a skipped word stays: `near` stops at it.
  const read = shown.replace(skip, (s) => s.replace(/[^.;।\n]/g, "*"));
  const found = words.flatMap((w) =>
    [...read.matchAll(w)].map((m) => {
      const end = m.index + m[0].length;
      return shown.slice(end - (m[1] ?? m[2] ?? m[0]).length, end);
    }),
  );
  return [...new Map(found.map((w) => [w.toLowerCase(), w])).values()];
};

/** Every safety promise in `text` as written there, each once whatever its capitals. Never allowed. */
export const safetyWordings = (text: string): string[] =>
  matches(text, [SAFETY_WORDING, FIREPROOF_AFTER_DOOR], NOT_A_DOOR);

/**
 * Every statement of what a lock does in a power cut. Allowed when the maker's sheet for that model
 * says so, which no code can know: the import lets it through and the admin warns.
 */
export const powerCutWordings = (text: string): string[] =>
  matches(text, [POWER_CUT_WORDING], WHETHER);
