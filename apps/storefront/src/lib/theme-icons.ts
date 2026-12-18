import "server-only";
import { createHash } from "node:crypto";
import type { LogoAsset } from "@technova/ui";
import { unstable_cache } from "next/cache";
import { tags } from "./data/tags.ts";
import { brandDataUrl } from "./brand-image.ts";
import { getStorefrontSettings } from "./data/settings.ts";
import { logoDataUrl, toCheckedPng } from "./og-theme.ts";
import { site } from "./site.ts";
import { siteTheme } from "./theme.ts";

// The square mark (issue 1423): the favicon, apple-touch icon and web-manifest icons follow the
// PUBLISHED theme's uploaded mark, else the client's built-in favicon.svg. Never the preview
// draft: browsers keep icons in their own cache, so a preview could leave the draft's icon behind.

/** Largest icon drawn from the mark (the manifest's 512 px icons). */
const MARK_SIDE = 512;

/** The published theme's uploaded mark, or undefined (the built-in icons). */
export async function publishedMark(): Promise<LogoAsset | undefined> {
  return siteTheme((await getStorefrontSettings())?.theme).logos.mark;
}

/**
 * The published theme's palette (issue 1448): the colours of the icons and the web manifest. Never
 * the preview draft, for the same reason as the mark.
 */
export async function publishedPalette(): Promise<string> {
  return siteTheme((await getStorefrontSettings())?.theme).palette;
}

/**
 * The image every icon draws: the uploaded mark checked and re-encoded as a 512 px PNG (media
 * host only, type by its bytes, decoded by sharp with a pixel limit), else the built-in
 * favicon.svg. An unreachable or broken upload falls back to the built-in one.
 */
export async function markImageSrc(
  mark: LogoAsset | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const uploaded =
    mark && (await logoDataUrl(mark, fetchFn, (buf, f) => toCheckedPng(buf, f, MARK_SIDE)));
  return uploaded || brandDataUrl(site.logos.favicon);
}

/**
 * `markImageSrc` for the icon routes: decoded and resized once per mark, then shared by every
 * icon request until admin settings change (`settings` tag) or 10 minutes pass.
 */
export const cachedMarkImageSrc = unstable_cache(
  (mark: LogoAsset | undefined) => markImageSrc(mark),
  ["theme-mark-icon"],
  { tags: [tags.settings], revalidate: 600 },
);

/**
 * A short version for the icon links (`?v=`), so browsers fetch the icons again after the mark
 * changes; null for the built-in icons (their links stay as they were).
 */
export function markVersion(mark: LogoAsset | undefined): string | null {
  return mark ? createHash("sha256").update(mark.src).digest("hex").slice(0, 10) : null;
}
