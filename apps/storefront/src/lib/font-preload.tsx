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
 *
 * A rendered <link> (React hoists it into <head>), not `preload()` from react-dom: that call only
 * reached the HTML of pages prerendered at build time, not pages rendered per request.
 */
export function FontPreload({ locale }: { locale: string }) {
  const href = locale === "bn" ? url(bengali400) : "";
  return href ? (
    <link rel="preload" href={href} as="font" type="font/woff2" crossOrigin="anonymous" />
  ) : null;
}
