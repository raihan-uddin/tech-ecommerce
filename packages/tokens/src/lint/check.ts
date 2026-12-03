// "No hard-coded colours or sizes" check (#42, quick version).
// Flags, in app and UI source:
//   - hex colours (#1d4ed8, #fff), rgb()/rgba()/hsl()/hsla()/oklch()/oklab() with literal numbers
//   - Tailwind arbitrary values for colours or lengths: bg-[#1d4ed8], text-[13px], p-[0.8rem], [color:#fff]
// A line containing "tn-allow-hardcoded" is skipped (use sparingly, with a reason).

export interface Finding {
  line: number;
  column: number;
  match: string;
  rule: "hex-colour" | "colour-function" | "arbitrary-value";
  message: string;
}

const HEX = /(?<![\w&/])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const FN = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(\s*[\d.]/g;
const ARBITRARY =
  /(?:^|[\s"'`{(:!])((?:[\w-]+:)*-?[a-z][\w-]*-\[(?:#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|oklch)\(|-?\d*\.?\d+(?:px|rem|em|vh|vw|%)?\b)[^\]]*\]|\[[a-z-]+:(?:#|\d)[^\]]*\])/g;

/** 3/4-digit hex only counts when it has a digit or repeats one letter (#fff), to skip ids like #add or #bed. */
function looksLikeShortHex(h: string): boolean {
  return /\d/.test(h) || /^(.)\1+$/i.test(h);
}

export function findHardcoded(source: string): Finding[] {
  const out: Finding[] = [];
  const lines = source.split("\n");
  lines.forEach((text, i) => {
    if (text.includes("tn-allow-hardcoded")) return;
    for (const m of text.matchAll(HEX)) {
      const body = m[1]!;
      if (body.length <= 4 && !looksLikeShortHex(body)) continue;
      out.push({
        line: i + 1,
        column: m.index! + 1,
        match: m[0],
        rule: "hex-colour",
        message: `Hard-coded colour ${m[0]}: use a token (e.g. bg-brand-primary or var(--tn-brand-primary)).`,
      });
    }
    for (const m of text.matchAll(FN)) {
      out.push({
        line: i + 1,
        column: m.index! + 1,
        match: m[0],
        rule: "colour-function",
        message: `Hard-coded colour ${m[0]}…): use a token.`,
      });
    }
    for (const m of text.matchAll(ARBITRARY)) {
      const cls = m[1]!;
      out.push({
        line: i + 1,
        column: m.index! + 1 + m[0].indexOf(cls),
        match: cls,
        rule: "arbitrary-value",
        message: `Arbitrary Tailwind value ${cls}: use a token utility (spacing, text-*, radius, colour).`,
      });
    }
  });
  return out;
}

/** Paths never checked: generated output, the token source itself, vector logos, the Figma export. */
export const DEFAULT_IGNORES = [
  /(^|\/)node_modules\//,
  /(^|\/)dist\//,
  /(^|\/)\.next\//,
  /(^|\/)packages\/tokens\/(src|figma|themes|scripts|test)\//,
  /(^|\/)clients\/[^/]+\/theme\.json$/,
  /\.svg$/,
  /\.(snap|lock)$/,
];

export const CHECKED_EXTENSIONS = /\.(tsx?|jsx?|mjs|cjs|css|scss|mdx)$/;
