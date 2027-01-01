// Self-hosted font files and @font-face rules (#40). No CDN.
//
// Inter (Latin UI text) is a variable font, one file for the weights in use (400-900), cut to
// the glyphs and OpenType features a page can reach (about 30 KB instead of 48: issue 1098).
// Hind Siliguri covers Bangla and the taka sign. Inter has no Bengali glyphs,
// so with font-family "Inter", "Hind Siliguri" the browser takes ৳ and Bangla
// from Hind Siliguri automatically.
//
// Two Hind Siliguri faces per weight:
//   - "taka" subset: only U+09F3 (৳), a few KB. Declared LAST, so for ৳ the
//     browser picks it (CSS Fonts: overlapping unicode-range faces are checked
//     in reverse order of declaration). English pages with prices download only this.
//   - full Bengali subset (~38 KB, hinting dropped: issue 1098): downloaded only when Bangla
//     text is on the page.
//
// "Hind Siliguri UI": a separate family with only the glyphs of Bangla UI labels that appear on
// English pages (the language switch "বাং" / "বাংলা"), SemiBold as in Figma. Labels use
// `font-bangla-ui`; a separate family (not a unicode-range slice of "Hind Siliguri") keeps every
// Bangla text run shaped by one font file, so /bn text never mixes two files mid-word.

export interface FontFile {
  /** file name in dist/fonts */
  file: string;
  /** source in node_modules, relative to the package root */
  from: string;
  family: string;
  weight: string;
  unicodeRange: string;
  /** subset to these code points instead of copying */
  subset?: string;
  /** drop the TrueType hinting, keep every glyph and layout feature (about half the bytes) */
  unhinted?: boolean;
  /**
   * Cut to the characters of `unicodeRange`, these OpenType features and this weight range. The
   * glyphs only another feature reaches (stylistic sets, small caps, fractions) go with it.
   */
  trim?: { features: string[]; wght: { min: number; max: number } };
  preload?: boolean;
}

export const INTER_LATIN_RANGE =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
export const BENGALI_RANGE =
  "U+0951-0952, U+0964-0965, U+0980-09FE, U+1CD0, U+1CD2, U+1CD5-1CD6, U+1CD8, U+1CE1, U+1CEA, U+1CED, U+1CF2, U+1CF5-1CF7, U+200C-200D, U+25CC, U+A8F1";
export const TAKA = "৳";
/** Glyphs of Bangla UI labels shown on English pages (language switch). */
export const BANGLA_UI_GLYPHS = "বাংলা";

/** Every character of a unicode-range value, e.g. "U+0041-0043, U+20AC" gives "ABC€". */
export function textOfRange(range: string): string {
  return range
    .split(",")
    .map((part) => {
      const [from, to = from] = part
        .trim()
        .slice(2)
        .split("-")
        .map((h) => parseInt(h, 16)) as [number, number?];
      return Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i)).join(
        "",
      );
    })
    .join("");
}

/**
 * The features a browser applies to Latin text without being asked (CSS Fonts 4, section 7.1),
 * plus `tnum` for the `tabular-nums` utility (prices, quantities) and its counterpart `pnum`
 * (36 bytes; without it the minus sign is drawn a fraction of a pixel off). A new
 * `font-variant-*` or `font-feature-settings` in the app needs its feature added here.
 */
export const INTER_FEATURES = [
  "calt",
  "ccmp",
  "clig",
  "kern",
  "liga",
  "locl",
  "mark",
  "mkmk",
  "pnum",
  "rlig",
  "rvrn",
  "tnum",
];

/** subset-font options for a `trim` face (the build and its test use the same ones). */
export const trimOptions = (trim: NonNullable<FontFile["trim"]>) => ({
  targetFormat: "woff2" as const,
  keepFeatures: trim.features,
  variationAxes: { wght: trim.wght },
});

/** unicode-range for exactly the code points of `text`, e.g. "U+0982, U+09AC". */
export function unicodeRangeOf(text: string): string {
  const cps = [...new Set([...text].map((c) => c.codePointAt(0)!))].sort((a, b) => a - b);
  return cps.map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`).join(", ");
}

/**
 * Theme display fonts (#698). A theme picks one with `displayFont` in clients/<id>/theme.json; it
 * only sets --tn-font-display, so the files below are fetched only by a page that uses the
 * family (a face is downloaded when text needs it). Latin only: Bangla and ৳ still come from
 * Hind Siliguri through the family stack in `displayStack`.
 */
export const DISPLAY_FONTS = {
  poppins: { family: "Poppins", metrics: "poppins" },
  montserrat: { family: "Montserrat", metrics: "montserrat" },
} as const;
export type DisplayFontKey = keyof typeof DISPLAY_FONTS;
export const isDisplayFont = (k: unknown): k is DisplayFontKey =>
  typeof k === "string" && Object.hasOwn(DISPLAY_FONTS, k);

/** font-family value for --tn-font-display: the face, its metric-matched fallback, then the body stack. */
export const displayStack = (key: DisplayFontKey) =>
  `"${DISPLAY_FONTS[key].family}", "${DISPLAY_FONTS[key].family} Fallback", "Inter", "Hind Siliguri", "Hind Siliguri Fallback", ui-sans-serif, system-ui, sans-serif`;

/** Hind Siliguri weights used in Figma (Regular, SemiBold, Bold). */
export const BANGLA_WEIGHTS = [400, 600, 700] as const;

export const FONT_FILES: FontFile[] = [
  {
    file: "inter-latin-wght.woff2",
    from: "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
    family: "Inter",
    // Regular to Black: no text in the shop is lighter than 400.
    weight: "400 900",
    unicodeRange: INTER_LATIN_RANGE,
    trim: { features: INTER_FEATURES, wght: { min: 400, max: 900 } },
    preload: true,
  },
  // Poppins is not a variable font: every weight a heading may use (Regular to Bold), so a
  // lighter heading never takes the 600 face (issue 361). A face downloads only when used.
  ...([400, 500, 600, 700] as const).map((w) => ({
    file: `poppins-latin-${w}.woff2`,
    from: `node_modules/@fontsource/poppins/files/poppins-latin-${w}-normal.woff2`,
    family: "Poppins",
    weight: String(w),
    unicodeRange: INTER_LATIN_RANGE,
  })),
  {
    file: "montserrat-latin-wght.woff2",
    from: "node_modules/@fontsource-variable/montserrat/files/montserrat-latin-wght-normal.woff2",
    family: "Montserrat",
    weight: "100 900",
    unicodeRange: INTER_LATIN_RANGE,
  },
  ...BANGLA_WEIGHTS.map((w) => ({
    file: `hind-siliguri-bengali-${w}.woff2`,
    from: `node_modules/@fontsource/hind-siliguri/files/hind-siliguri-bengali-${w}-normal.woff2`,
    family: "Hind Siliguri",
    weight: String(w),
    unicodeRange: BENGALI_RANGE,
    unhinted: true,
  })),
  {
    file: "hind-siliguri-ui-600.woff2",
    from: "node_modules/@fontsource/hind-siliguri/files/hind-siliguri-bengali-600-normal.woff2",
    family: "Hind Siliguri UI",
    weight: "600",
    unicodeRange: unicodeRangeOf(BANGLA_UI_GLYPHS),
    subset: BANGLA_UI_GLYPHS,
  },
  // taka faces last: they win for U+09F3
  ...BANGLA_WEIGHTS.map((w) => ({
    file: `hind-siliguri-taka-${w}.woff2`,
    from: `node_modules/@fontsource/hind-siliguri/files/hind-siliguri-bengali-${w}-normal.woff2`,
    family: "Hind Siliguri",
    weight: String(w),
    unicodeRange: "U+09F3",
    subset: TAKA,
  })),
];

export const FONT_LICENSES = [
  { file: "LICENSE-Inter-OFL.txt", from: "node_modules/@fontsource-variable/inter/LICENSE" },
  { file: "LICENSE-HindSiliguri-OFL.txt", from: "node_modules/@fontsource/hind-siliguri/LICENSE" },
  { file: "LICENSE-Poppins-OFL.txt", from: "node_modules/@fontsource/poppins/LICENSE" },
  {
    file: "LICENSE-Montserrat-OFL.txt",
    from: "node_modules/@fontsource-variable/montserrat/LICENSE",
  },
];

export interface FontMetrics {
  ascent: number;
  descent: number;
  lineGap: number;
  unitsPerEm: number;
  xWidthAvg: number;
}

/**
 * A local-Arial face scaled to the metrics of `target`, so the page does not move when the web
 * font replaces it (no layout shift with `font-display: swap`). Same formula as next/font.
 */
export function fallbackFace(
  family: string,
  target: FontMetrics,
  ref: FontMetrics,
  weight = "100 900",
): string {
  const pct = (n: number) => `${+(n * 100).toFixed(2)}%`;
  const size = target.xWidthAvg / target.unitsPerEm / (ref.xWidthAvg / ref.unitsPerEm);
  const div = target.unitsPerEm * size;
  return (
    `@font-face {\n  font-family: "${family} Fallback";\n  font-weight: ${weight};\n  src: local("Arial");\n` +
    `  size-adjust: ${pct(size)};\n  ascent-override: ${pct(target.ascent / div)};\n` +
    `  descent-override: ${pct(Math.abs(target.descent) / div)};\n  line-gap-override: ${pct(target.lineGap / div)};\n}`
  );
}

/**
 * How wide Hind Siliguri sets Bangla text compared with the device's Noto Sans Bengali (Android,
 * Linux): all 1,292 different Bangla words of the storefront's messages, measured in Chromium
 * (issue 2015). Published font metrics only count Latin letters. Two versions of Noto are in use
 * under one name, so `size` is the middle of both (2.x / 3.x): 0.916 / 0.928, 0.876 / 0.920,
 * 0.890 / 0.934. Nine words in ten are within about 6% of the measured size.
 */
const NOTO_BENGALI = [
  { weight: 400, local: "Regular", size: 0.922 },
  { weight: 600, local: "Bold", size: 0.898 },
  { weight: 700, local: "Bold", size: 0.912 },
];

/**
 * The device's own Bangla font scaled to Hind Siliguri (`target`), shown until that has arrived,
 * so the page does not move then (issue 2015). Nothing is downloaded. A device without Noto Sans
 * Bengali (Windows, Apple) shows its own font unscaled, as before.
 * The range includes ৳: on English pages it may briefly show in the scaled device font.
 */
export function banglaFallbackFaces(
  target: Pick<FontMetrics, "ascent" | "descent" | "unitsPerEm">,
) {
  const pct = (n: number) => `${+(n * 100).toFixed(2)}%`;
  return NOTO_BENGALI.map(({ weight, local, size }) => {
    const div = target.unitsPerEm * size;
    return (
      `@font-face {\n  font-family: "Hind Siliguri Fallback";\n  font-weight: ${weight};\n` +
      `  src: local("Noto Sans Bengali ${local}"), local("NotoSansBengali-${local}");\n` +
      `  unicode-range: ${BENGALI_RANGE};\n  size-adjust: ${pct(size)};\n` +
      `  ascent-override: ${pct(target.ascent / div)};\n` +
      `  descent-override: ${pct(Math.abs(target.descent) / div)};\n  line-gap-override: 0%;\n}`
    );
  });
}

/** fonts.css, with urls relative to the css file (dist/fonts.css -> dist/fonts/*). */
export function fontsCss(
  files: FontFile[] = FONT_FILES,
  base = "./fonts/",
  fallbacks: string[] = [],
): string {
  const faces = files.map(
    (f) =>
      `@font-face {\n  font-family: "${f.family}";\n  font-style: normal;\n  font-weight: ${f.weight};\n  font-display: swap;\n` +
      `  src: url("${base}${f.file}") format("woff2");\n  unicode-range: ${f.unicodeRange};\n}`,
  );
  return (
    "/* @technova/tokens: self-hosted fonts (SIL OFL 1.1, licences in ./fonts/). Generated; do not edit. */\n" +
    [...faces, ...fallbacks].join("\n\n") +
    "\n"
  );
}
