import "server-only";
import type { LogoAsset } from "@technova/ui";
import { tags } from "./data/tags.ts";
import { isMediaImageUrl } from "./theme.ts";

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

const MAX_BYTES = 2 * 1024 * 1024;
/** Largest image sharp will decode (the backend's 4096 px a side). */
const MAX_PIXELS = 4096 * 4096;

export type LogoFormat = "png" | "jpeg" | "webp";

/** A logo's type from its first bytes (PNG, JPEG or WebP: what the backend accepts), else null. */
export function sniffLogo(buf: Buffer): LogoFormat | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    return "png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (
    buf.length >= 12 &&
    buf.toString("latin1", 0, 4) === "RIFF" &&
    buf.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/**
 * Decodes the image with sharp (pixel limit, any decode error fails) and writes it again as PNG,
 * or null when sharp sees another format than the bytes claimed. Nothing the server fetched is
 * handed to the renderer as it came. `side`: fitted inside a square of that many pixels (the
 * square mark's app icons, issue 1423), with transparent bars should it not be square.
 */
export async function toCheckedPng(
  buf: Buffer,
  format: LogoFormat,
  side?: number,
): Promise<Buffer | null> {
  const sharp = (await import("sharp")).default;
  const image = sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: "error" });
  const meta = await image.metadata();
  if (meta.format !== format) return null;
  if (side) {
    image.resize(side, side, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } });
  }
  return image.png().toBuffer();
}

/**
 * An uploaded logo as a PNG data URL `ImageResponse` can draw, or null on any problem: not on
 * the media host (media.<domain>, where uploads live), unreachable, too large, not a PNG, JPEG or
 * WebP by its bytes (the Content-Type header is not trusted), or not decodable.
 */
export async function logoDataUrl(
  logo: LogoAsset,
  fetchFn: typeof fetch = fetch,
  toPng: (buf: Buffer, format: LogoFormat) => Promise<Buffer | null> = toCheckedPng,
): Promise<string | null> {
  if (!isMediaImageUrl(logo.src)) return null;
  try {
    // Kept in the data cache like the settings it comes from (the OG route renders per request).
    const res = await fetchFn(logo.src, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      cache: "force-cache",
      next: { tags: [tags.settings], revalidate: 600 },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_BYTES) return null;
    const format = sniffLogo(buf);
    if (!format) return null;
    const png = await toPng(buf, format);
    return png ? `data:image/png;base64,${png.toString("base64")}` : null;
  } catch {
    return null;
  }
}
