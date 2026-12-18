import { imageUrlsProblem } from "./home-banners";

// Logo slots of Theme & Layout (issue 357). Staff upload a logo for light backgrounds, one for
// dark backgrounds (the header bar), one for the footer and a square mark for the favicon and app
// icons (issue 1423); each is a media
// library image on the public media host, saved in the theme value as {url, width, height}, so it
// goes through draft → publish → versions → rollback with the rest of the theme. An empty slot
// keeps the client's built-in logo.

/** Logos are small: 2 MB at most (the banner limit; the media library allows 5 MB). */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
/** Largest side we accept, in pixels. */
export const MAX_LOGO_SIDE = 4096;
/** `mark` (issue 1423): the square mark the favicon and app icons are drawn from. */
export const LOGO_SLOTS = ["light", "dark", "footer", "mark"] as const;
export type LogoSlot = (typeof LOGO_SLOTS)[number];
/** Smallest side of the square mark: the web manifest's largest icon is 512 px. */
export const MIN_MARK_SIDE = 512;

/**
 * Why an image cannot be the square mark, or null: it must be square and at least 512 px a side
 * (the manifest's largest icon), so no icon is drawn from an enlarged or stretched image.
 */
export function markSizeProblem(size: ImageSize): string | null {
  if (size.width !== size.height) return "The square mark must be square (as wide as it is tall).";
  if (size.width < MIN_MARK_SIDE) {
    return `The square mark must be at least ${MIN_MARK_SIDE} x ${MIN_MARK_SIDE} px.`;
  }
  return null;
}

export type ImageSize = { width: number; height: number };

const u16be = (b: Buffer, o: number) => b.readUInt16BE(o);
const u24le = (b: Buffer, o: number) => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);

function pngSize(b: Buffer): ImageSize | null {
  // Signature (8) + IHDR length (4) + "IHDR" (4) + width (4) + height (4).
  if (b.length < 24 || b.toString("latin1", 12, 16) !== "IHDR") return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function jpegSize(b: Buffer): ImageSize | null {
  let o = 2;
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) return null;
    const marker = b[o + 1]!;
    if (marker === 0xff) {
      o += 1;
      continue;
    }
    // Standalone markers have no length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      o += 2;
      continue;
    }
    const len = u16be(b, o + 2);
    // SOF0..SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: u16be(b, o + 5), width: u16be(b, o + 7) };
    }
    if (len < 2) return null;
    o += 2 + len;
  }
  return null;
}

function webpSize(b: Buffer): ImageSize | null {
  if (b.length < 30) return null;
  const chunk = b.toString("latin1", 12, 16);
  if (chunk === "VP8X") return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  if (chunk === "VP8 ") {
    return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

/**
 * Pixel size of a PNG, JPEG or WebP from its header bytes, or null (any other type, or a header
 * we cannot read). AVIF is not read: a logo is PNG, WebP or JPEG.
 */
export function imageSize(buf: Buffer, mime: string): ImageSize | null {
  try {
    const size =
      mime === "image/png"
        ? pngSize(buf)
        : mime === "image/jpeg"
          ? jpegSize(buf)
          : mime === "image/webp"
            ? webpSize(buf)
            : null;
    if (!size || size.width < 1 || size.height < 1) return null;
    return size;
  } catch {
    return null;
  }
}

type LogoValue = Partial<Record<LogoSlot, { url?: unknown }>>;

/**
 * Why the theme's logos cannot be saved, or null: each must be an image on this shop's public
 * media host (S3_FILE_URL) that answers as WebP, AVIF, JPEG or PNG of at most 2 MB (the checks
 * of home banners). `logos` absent = nothing to check.
 */
export async function logoProblem(
  logos: unknown,
  mediaUrl: string | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  if (!logos || typeof logos !== "object") return null;
  const value = logos as LogoValue;
  const urls = LOGO_SLOTS.flatMap((slot) => {
    const url = value[slot]?.url;
    return typeof url === "string" ? [{ where: `logos.${slot}`, url }] : [];
  });
  return imageUrlsProblem(urls, mediaUrl, fetchFn);
}

/**
 * Why the payment methods' logos (Admin → Payments, issue 1115) cannot be saved, or null: the
 * same checks as the theme logos (this shop's media host, WebP/AVIF/JPEG/PNG, ≤ 2 MB).
 */
export async function paymentLogosProblem(
  payments: unknown,
  mediaUrl: string | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const methods = (payments as { methods?: { logo?: { url?: unknown } }[] } | null)?.methods;
  if (!Array.isArray(methods)) return null;
  const urls = methods.flatMap((m, i) => {
    const url = m?.logo?.url;
    return typeof url === "string" ? [{ where: `methods.${i}.logo`, url }] : [];
  });
  return imageUrlsProblem(urls, mediaUrl, fetchFn);
}
