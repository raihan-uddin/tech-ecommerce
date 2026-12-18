import "server-only";
import type { LogoAsset } from "@technova/ui";
import { tags } from "./data/tags.ts";
import { isOwnImageUrl } from "./theme.ts";

// The default social share image follows the published theme (issue 357): the header colour of
// the published palette and the uploaded dark-background logo, else the build-time ones.

/**
 * A light-appearance colour from a palette's CSS (`--tn-<name>: #hex` in its first, light block),
 * or null when the CSS has no plain hex for it.
 */
export function paletteColor(css: string, name: string): string | null {
  const escaped = name.replace(/[^a-z0-9-]/g, "");
  const m = new RegExp(`--tn-${escaped}:\\s*(#[0-9a-fA-F]{3,8})\\s*[;}]`).exec(css);
  return m ? m[1]! : null;
}

/** Image types satori (next/og) draws as they are. */
const DRAWABLE = new Set(["image/png", "image/jpeg"]);
const MAX_BYTES = 2 * 1024 * 1024;

/**
 * An uploaded logo as a data URL `ImageResponse` can draw, or null on any problem (not on our
 * own domains, unreachable, not an image, too large). WebP and AVIF are turned into PNG first.
 */
export async function logoDataUrl(
  logo: LogoAsset,
  fetchFn: typeof fetch = fetch,
  toPng: (buf: Buffer) => Promise<Buffer> = async (buf) =>
    (await import("sharp")).default(buf).png().toBuffer(),
): Promise<string | null> {
  if (!isOwnImageUrl(logo.src)) return null;
  try {
    // Kept in the data cache like the settings it comes from (the OG route renders per request).
    const res = await fetchFn(logo.src, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      cache: "force-cache",
      next: { tags: [tags.settings], revalidate: 600 },
    });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!type.startsWith("image/") || type === "image/svg+xml") return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_BYTES) return null;
    const png = DRAWABLE.has(type) ? buf : await toPng(buf);
    return `data:${DRAWABLE.has(type) ? type : "image/png"};base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}
