import { preload } from "react-dom";
import bengali400 from "@technova/tokens/fonts/hind-siliguri-bengali-400.woff2";

/** URL of an imported asset: a string, or an object with `src` (bundler-dependent). */
const url = (a: unknown): string =>
  typeof a === "string" ? a : ((a as { src?: string } | null)?.src ?? "");

/**
 * Preloads the regular Bengali face on /bn (issue 1098), so Bangla text does not wait for fonts.css
 * to be parsed before the font is found. Only that face: the 600 and 700 faces (headings, buttons)
 * still come from fonts.css, because preloading all three (about 220 KB) took bandwidth from the
 * product photo. Inter is not preloaded: English text paints at once in the fallback face
 * (`font-display: swap`), and a preload slowed the product photo. The import resolves to the same
 * hashed file fonts.css points at, so nothing downloads twice.
 */
export function preloadFonts(locale: string) {
  const files = locale === "bn" ? [bengali400] : [];
  for (const f of files) {
    const href = url(f);
    if (href) preload(href, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  }
}
