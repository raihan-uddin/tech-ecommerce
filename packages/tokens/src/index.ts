// Public runtime API of @technova/tokens (no fs; safe in browsers and the admin).
// Resolved values for every theme are in "@technova/tokens/tokens.json".
export {
  COLOR_TOKENS,
  COLOR_TOKEN_NAMES,
  type Appearance,
  type ColorTokenDef,
} from "./semantic.ts";
export {
  CONTRAST_PAIRS,
  checkContrast,
  type ContrastPair,
  type ContrastResult,
} from "./contrast.ts";
export {
  contrastRatio,
  ensureContrast,
  luminance,
  mix,
  parseHex,
  toHex,
  withAlpha,
} from "./color.ts";
export {
  BREAKPOINT,
  COMPONENT_RADIUS,
  FONT,
  LAYOUT,
  RADIUS,
  SHADOW,
  TEXT,
  SPACING_STEPS,
} from "./scales.ts";
export { cssVar } from "./css.ts";
export { DISPLAY_FONTS, displayStack, isDisplayFont, type DisplayFontKey } from "./fonts.ts";

/** Attribute names the storefront sets on <html>. */
export const THEME_ATTRIBUTE = "data-theme";
export const APPEARANCE_ATTRIBUTE = "data-appearance";
export type AppearanceSetting = "light" | "dark" | "system";
