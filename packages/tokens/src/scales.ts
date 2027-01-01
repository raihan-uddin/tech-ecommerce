// Non-colour tokens. Figma has no variables or styles for these yet, so they
// are kept here, taken from docs/design/design-system.md §4–§6 (measured from
// 283:1159; off-scale values snapped, lead decision 3 Dec 2026). Text sizes and
// line heights come from the Figma text styles in figma/variables.json and are
// checked against them by test/build.test.ts.

const rem = (px: number) => `${+(px / 16).toFixed(4)}rem`;
export { rem };

export const FONT = {
  sans: '"Inter", "Hind Siliguri", "Hind Siliguri Fallback", ui-sans-serif, system-ui, sans-serif',
  /** Theme display font (G6). Inter at launch; a theme can override --tn-font-display. */
  display: "var(--tn-font-sans)",
  bangla:
    '"Hind Siliguri", "Hind Siliguri Fallback", "Inter", ui-sans-serif, system-ui, sans-serif',
  /**
   * Bangla UI labels shown on English pages (the "বাং" / "বাংলা" language switch): a tiny subset
   * family first, so English pages never download the full Bengali file (see fonts.ts).
   */
  banglaUi:
    '"Hind Siliguri UI", "Hind Siliguri", "Hind Siliguri Fallback", "Inter", ui-sans-serif, system-ui, sans-serif',
  mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
} as const;

/**
 * Type scale. `figmaStyle` names the Figma text style it must match.
 * `bn` is the line height used under :lang(bn) (Hind Siliguri needs more room
 * for vowel signs and conjuncts; design-system.md §4.3).
 */
export const TEXT = [
  { name: "display", figmaStyle: "Display", size: 40, leading: 48, weight: 700, bn: 56 },
  // Home hero titles: desktop slide (198:11) and the mobile banner (198:10563, 22 px extra bold).
  { name: "hero", figmaStyle: null, size: 44, leading: 50, weight: 700, bn: 62 },
  { name: "hero-sm", figmaStyle: null, size: 22, leading: 27, weight: 800, bn: 34 },
  // Home hero B title (246:14469): 52 px extra bold at 1.3. No Figma text style.
  { name: "hero-lg", figmaStyle: null, size: 52, leading: 68, weight: 800, bn: 74 },
  { name: "h1", figmaStyle: "H1", size: 32, leading: 40, weight: 700, bn: 46 },
  { name: "h2", figmaStyle: "H2", size: 24, leading: 32, weight: 700, bn: 36 },
  { name: "h3", figmaStyle: "H3", size: 18, leading: 26, weight: 600, bn: 28 },
  { name: "h4", figmaStyle: null, size: 20, leading: 28, weight: 700, bn: 30 },
  { name: "price", figmaStyle: "Price", size: 18, leading: 24, weight: 700, bn: 28 },
  // Price on the phone product card (TM-01 198:10603): no Figma text style yet.
  { name: "price-sm", figmaStyle: null, size: 15, leading: 24, weight: 700, bn: 24 },
  { name: "body-lg", figmaStyle: "Body/Large", size: 16, leading: 24, weight: 400, bn: 26 },
  { name: "body", figmaStyle: "Body", size: 14, leading: 20, weight: 400, bn: 22 },
  { name: "body-sm", figmaStyle: null, size: 13, leading: 18, weight: 400, bn: 20 },
  { name: "caption", figmaStyle: "Caption", size: 12, leading: 16, weight: 400, bn: 18 },
  // Count badges on the header icons (45:16797): no Figma text style yet.
  { name: "micro", figmaStyle: null, size: 11, leading: 16, weight: 600, bn: 16 },
  // 404 numeral (252:60051 desktop 246×145, M37 138:2083 mobile 151×87). No text style.
  // Sizes are the Inter Bold widths of "404" at weight 700 (the em box is wider than the
  // font's default instance). Digits, so Bangla keeps the same leading.
  { name: "display-md", figmaStyle: null, size: 75, leading: 87, weight: 700, bn: 87 },
  { name: "display-lg", figmaStyle: null, size: 121, leading: 145, weight: 700, bn: 145 },
  // Admin B · Modern (142:2): page title 28 px extra bold (149:2606) and rail labels 10 px medium
  // (149:2443). No Figma text styles.
  { name: "title", figmaStyle: null, size: 28, leading: 34, weight: 800, bn: 40 },
  { name: "nano", figmaStyle: null, size: 10, leading: 12, weight: 500, bn: 14 },
  // Auth style C (252:47619): the sign-in heading is 34/42. No Figma text style. Bangla leading 48.
  { name: "auth", figmaStyle: null, size: 34, leading: 42, weight: 700, bn: 48 },
  // Auth visual panel title (252:47619): 36/44. No Figma text style. Bangla leading 52.
  { name: "lead", figmaStyle: null, size: 36, leading: 44, weight: 700, bn: 52 },
] as const;

/** Radius scale (px). `card` is a component token a theme may change (#353). */
export const RADIUS = {
  xs: 4,
  sm: 6,
  md: 8,
  lg: 10,
  xl: 12,
  "2xl": 16,
  "3xl": 20,
  // Home hero slider and side banners (Figma 198:8, 198:33).
  hero: 18,
  // Small photo and category tiles: phone hero photo (211:4303), category strip (198:42, 198:10567).
  tile: 14,
  // Auth card (252:47619) is 24; the visual panel beside it is 28.
  auth: 24,
  panel: 28,
  // Admin B · Modern icon rail (149:2436).
  rail: 22,
  full: 9999,
} as const;

export const COMPONENT_RADIUS = {
  card: "var(--tn-radius-xl)",
  // The phone product card (TM-01 198:10599): 14 px, 2 px over the card radius, so a theme
  // that overrides --tn-radius-card (issue 947) changes the phone card too.
  "card-phone": `calc(var(--tn-radius-card) + ${rem(2)})`,
  button: "var(--tn-radius-md)",
  input: "var(--tn-radius-md)",
  badge: "var(--tn-radius-xs)",
  modal: "var(--tn-radius-2xl)",
} as const;

/** Shadow colour: Figma #0F1729 snapped to text-primary light #0F172A (15 23 42). */
export const SHADOW = {
  card: "0 2px 4px rgb(15 23 42 / 0.05)",
  dropdown: "0 8px 24px rgb(15 23 42 / 0.06)",
  sticky: "0 4px 16px rgb(0 0 0 / 0.18)",
  overlay: "0 16px 40px rgb(15 23 42 / 0.2)",
  focus: "0 0 0 3px var(--tn-focus-ring-soft)",
  pressed: "inset 0 2px 4px rgb(0 0 0 / 0.22)",
  // Home promo banner photo circle (Figma 222:6803).
  promo: "0 8px 24px rgb(0 0 0 / 0.18)",
  // Admin B · Modern cards, command bar and pills (149:2486, 149:2614): Figma #0F1733 at 6%,
  // snapped like the others to text-primary light.
  float: "0 8px 24px rgb(15 23 42 / 0.06)",
  // Auth field focus (252:47619): 4 px ring at 16% of the theme brand. The shared focus token stays 3 px / 18%.
  field: "0 0 0 4px color-mix(in srgb, var(--tn-brand-primary) 16%, transparent)",
  // Auth primary button (252:47619): 8 px 20 px, spread -6 px, at 28% of the theme brand.
  auth: "0 8px 20px -6px color-mix(in srgb, var(--tn-brand-primary) 28%, transparent)",
} as const;

/**
 * Breakpoints (min-width, px). Design frames: 390 mobile, 834 tablet, 1440 desktop. `2xl`: wide
 * screens, where the page content passes 1296 px and the header has room for the Package Builder
 * label beside a full-width search.
 */
export const BREAKPOINT = { md: 768, lg: 1024, xl: 1280, "2xl": 1536 } as const;

/**
 * Page container and gutters (px). `container` is the content width at the 1440 desktop frame
 * (Figma 283:1159: 120 px side margins). Wider screens keep `desktopMargin` until the content
 * reaches `containerMax` (owner decision, 4 Dec, issue 870).
 */
export const LAYOUT = {
  container: 1200,
  containerMax: 1440,
  desktopMargin: 120,
  gutterMobile: 16,
  gutterTablet: 32,
  sectionGap: 48,
  productGridGap: 10,
  productGridColumns: 5,
} as const;

/** Tailwind spacing base: 4px, so p-4 = 16px. Allowed steps are listed for the lint rule. */
export const SPACING_BASE = 4;
export const SPACING_STEPS = [
  0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 12, 16, 20, 30,
] as const;
