// Self-hosted font files and @font-face rules (#40). No CDN.
//
// Inter (Latin UI text) is a variable font, one file for weights 100-900.
// Hind Siliguri covers Bangla and the taka sign. Inter has no Bengali glyphs,
// so with font-family "Inter", "Hind Siliguri" the browser takes ৳ and Bangla
// from Hind Siliguri automatically.
//
// Two Hind Siliguri faces per weight:
//   - "taka" subset: only U+09F3 (৳), a few KB. Declared LAST, so for ৳ the
//     browser picks it (CSS Fonts: overlapping unicode-range faces are checked
//     in reverse order of declaration). English pages with prices download only this.
//   - full Bengali subset (~72 KB): downloaded only when Bangla text is on the page.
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
  preload?: boolean;
}

export const INTER_LATIN_RANGE =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
export const BENGALI_RANGE =
  "U+0951-0952, U+0964-0965, U+0980-09FE, U+1CD0, U+1CD2, U+1CD5-1CD6, U+1CD8, U+1CE1, U+1CEA, U+1CED, U+1CF2, U+1CF5-1CF7, U+200C-200D, U+25CC, U+A8F1";
export const TAKA = "৳";
/** Glyphs of Bangla UI labels shown on English pages (language switch). */
export const BANGLA_UI_GLYPHS = "বাংলা";

/** unicode-range for exactly the code points of `text`, e.g. "U+0982, U+09AC". */
export function unicodeRangeOf(text: string): string {
  const cps = [...new Set([...text].map((c) => c.codePointAt(0)!))].sort((a, b) => a - b);
  return cps.map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`).join(", ");
}

/** Hind Siliguri weights used in Figma (Regular, SemiBold, Bold). */
export const BANGLA_WEIGHTS = [400, 600, 700] as const;

/**
 * Heading fonts a shop may pick in Theme & Layout (issue 361), Latin, in the two heading weights
 * of the type scale. A browser requests a face only when text uses its family, so shops that
 * keep Inter headings never download these.
 */
export const HEADING_FAMILIES = { poppins: "Poppins", montserrat: "Montserrat" } as const;
export const HEADING_WEIGHTS = [600, 700] as const;

export const FONT_FILES: FontFile[] = [
  {
    file: "inter-latin-wght.woff2",
    from: "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
    family: "Inter",
    weight: "100 900",
    unicodeRange: INTER_LATIN_RANGE,
    preload: true,
  },
  ...Object.entries(HEADING_FAMILIES).flatMap(([id, family]) =>
    HEADING_WEIGHTS.map((w) => ({
      file: `${id}-latin-${w}.woff2`,
      from: `node_modules/@fontsource/${id}/files/${id}-latin-${w}-normal.woff2`,
      family,
      weight: String(w),
      unicodeRange: INTER_LATIN_RANGE,
    })),
  ),
  ...BANGLA_WEIGHTS.map((w) => ({
    file: `hind-siliguri-bengali-${w}.woff2`,
    from: `node_modules/@fontsource/hind-siliguri/files/hind-siliguri-bengali-${w}-normal.woff2`,
    family: "Hind Siliguri",
    weight: String(w),
    unicodeRange: BENGALI_RANGE,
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
  { file: "LICENSE-Montserrat-OFL.txt", from: "node_modules/@fontsource/montserrat/LICENSE" },
];

/** fonts.css, with urls relative to the css file (dist/fonts.css -> dist/fonts/*). */
export function fontsCss(files: FontFile[] = FONT_FILES, base = "./fonts/"): string {
  const faces = files.map(
    (f) =>
      `@font-face {\n  font-family: "${f.family}";\n  font-style: normal;\n  font-weight: ${f.weight};\n  font-display: swap;\n` +
      `  src: url("${base}${f.file}") format("woff2");\n  unicode-range: ${f.unicodeRange};\n}`,
  );
  return (
    "/* @technova/tokens: self-hosted fonts (SIL OFL 1.1, licences in ./fonts/). Generated; do not edit. */\n" +
    faces.join("\n\n") +
    "\n"
  );
}
