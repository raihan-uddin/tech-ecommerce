import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  inMB,
  MAX_DOCUMENT_BYTES,
  MAX_IMAGE_BYTES,
  MAX_UPLOAD_REQUEST_BYTES,
  MULTIPART_OVERHEAD_BYTES,
} from "./upload-limits";

/**
 * Public uploads are images only (security review 12 Dec, H1, issue 371). Files uploaded
 * through `POST /admin/uploads` are public on `media.<domain>`, which is same-site with the
 * admin, so an HTML or SVG file there could act as a page of the shop. The type is read from
 * the file's first bytes, never from what the browser declared, and the stored type and file
 * extension are set from it. No SVG (it can carry script), no PDF (spec sheets are links).
 */

export type ImageType = { mime: string; ext: string };

const ascii = (buf: Buffer, start: number, end: number) =>
  buf.length >= end ? buf.toString("latin1", start, end) : "";

/** The image type of a file from its magic bytes, or null when it is not an allowed image. */
export function sniffImage(buf: Buffer): ImageType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (ascii(buf, 0, 8) === "\x89PNG\r\n\x1a\n") return { mime: "image/png", ext: "png" };
  if (["GIF87a", "GIF89a"].includes(ascii(buf, 0, 6))) return { mime: "image/gif", ext: "gif" };
  if (ascii(buf, 0, 4) === "RIFF" && ascii(buf, 8, 12) === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  // AVIF: an ISO-BMFF `ftyp` box whose major or compatible brands include avif/avis.
  if (ascii(buf, 4, 8) === "ftyp") {
    const size = Math.min(buf.readUInt32BE(0), buf.length, 256);
    const brands = [ascii(buf, 8, 12)];
    for (let at = 16; at + 4 <= size; at += 4) brands.push(ascii(buf, at, at + 4));
    if (brands.some((b) => b === "avif" || b === "avis"))
      return { mime: "image/avif", ext: "avif" };
  }
  return null;
}

/** `name.html` with a PNG inside becomes `name.png`. */
export function withExtension(filename: string, ext: string): string {
  const base = filename.replace(/\.[^./\\]*$/, "") || "image";
  return `${base}.${ext}`;
}

type MulterFile = { buffer: Buffer; mimetype: string; originalname: string };

/**
 * Too large (issue 2337). Medusa's admin shows the message as it is, so it has both languages;
 * `code` and `max_bytes` are for the new admin and other clients.
 */
function tooLarge(res: MedusaResponse, maxBytes: number, en: string, bn: string) {
  res.status(413).json({
    type: "invalid_data",
    code: "file_too_large",
    max_bytes: maxBytes,
    message: `${en} / ${bn}`,
  });
}

const PHOTO_TOO_LARGE = [
  `The file is too large: at most ${inMB(MAX_IMAGE_BYTES)} per photo and ${inMB(MAX_UPLOAD_REQUEST_BYTES)} per upload. Save the photo with a lower quality or a smaller width and height, then try again.`,
  `ফাইলটি বেশি বড়: প্রতিটি ছবি সর্বোচ্চ ${inMB(MAX_IMAGE_BYTES)}, একবারে সর্বোচ্চ ${inMB(MAX_UPLOAD_REQUEST_BYTES)}। ছবির কোয়ালিটি অথবা প্রস্থ ও উচ্চতা কমিয়ে সেভ করুন, তারপর আবার চেষ্টা করুন।`,
] as const;

const CSV_TOO_LARGE = [
  `The file is too large: a product CSV may have at most ${inMB(MAX_DOCUMENT_BYTES)}. Split it into smaller files and import them one after the other.`,
  `ফাইলটি বেশি বড়: প্রোডাক্ট CSV সর্বোচ্চ ${inMB(MAX_DOCUMENT_BYTES)} হতে পারে। ফাইলটি কয়েকটি ছোট ফাইলে ভাগ করে একটির পর একটি ইমপোর্ট করুন।`,
] as const;

/** Medusa's two multipart routes (memory multer, no limit of its own) and what they may take. */
const MULTIPART_LIMITS: Record<string, { max: number; words: readonly [string, string] }> = {
  "/admin/uploads": { max: MAX_UPLOAD_REQUEST_BYTES, words: PHOTO_TOO_LARGE },
  "/admin/products/import": { max: MAX_DOCUMENT_BYTES, words: CSV_TOO_LARGE },
};

/**
 * Before Medusa's multer reads a multipart body into memory (issue 2337): a body larger than its
 * route allows is refused by its Content-Length at once. A body without a length (HTTP/2 makes it
 * optional, and a proxy may send the body chunked) is counted as it arrives and stopped at the
 * same limit. Runs in the `/admin/*` chain, which Medusa places before the routes' own middlewares.
 */
export function uploadSizeGuard(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const mime = (req.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  // Medusa's router ignores case and a trailing slash, so compare the same way.
  const path = (req.originalUrl ?? req.url).split("?")[0]!.toLowerCase().replace(/\/+$/, "");
  const limit = MULTIPART_LIMITS[path];
  if (req.method !== "POST" || mime !== "multipart/form-data" || !limit) return next();
  const cap = limit.max + MULTIPART_OVERHEAD_BYTES;
  const length = req.get("content-length");
  if (length !== undefined && /^\d{1,15}$/.test(length)) {
    if (Number(length) > cap) return tooLarge(res, limit.max, ...limit.words);
    return next();
  }
  stopPast(req, res, cap, () => tooLarge(res, limit.max, ...limit.words));
  next();
}

/**
 * Counts a body as it streams and stops it past `cap`: multer gets nothing more, the answer is
 * 413 (once, if none was sent yet), and the connection is closed after it. The stream is paused
 * right after the counter is added, so no chunk flows before multer pipes it; from then on every
 * chunk reaches both.
 */
export function stopPast(req: MedusaRequest, res: MedusaResponse, cap: number, refuse: () => void) {
  let seen = 0;
  const count = (chunk: Buffer) => {
    seen += chunk.length;
    if (seen <= cap) return;
    req.off("data", count);
    req.unpipe();
    if (!res.headersSent) {
      res.setHeader("Connection", "close");
      refuse();
    }
    if (res.writableFinished) req.destroy();
    else res.once("finish", () => req.destroy());
  };
  req.on("data", count);
  req.pause();
}

/** After Medusa's multer on `POST /admin/uploads`: refuse non-images and photos over the limit, fix type and name. */
export function imageUploadsOnly(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const files = ((req as { files?: unknown }).files ?? []) as MulterFile[];
  if (files.some((f) => Buffer.isBuffer(f.buffer) && f.buffer.length > MAX_IMAGE_BYTES)) {
    return tooLarge(res, MAX_IMAGE_BYTES, ...PHOTO_TOO_LARGE);
  }
  for (const file of files) {
    const type = Buffer.isBuffer(file.buffer) ? sniffImage(file.buffer) : null;
    if (!type) {
      res.status(400).json({
        type: "invalid_data",
        message: "Only JPEG, PNG, WebP, AVIF or GIF images can be uploaded.",
      });
      return;
    }
    file.mimetype = type.mime;
    file.originalname = withExtension(file.originalname, type.ext);
  }
  next();
}

/**
 * Without file storage a product import cannot start. Medusa's import page shows this message as
 * it is, so it has both languages.
 */
export const IMPORT_NEEDS_STORAGE =
  "Nothing was imported. The import needs file storage, and that is not set up yet. Tell our support. / কিছুই ইমপোর্ট হয়নি। ইমপোর্টের জন্য ফাইল স্টোরেজ লাগে, আর সেটি এখনো চালু করা হয়নি। আমাদের সাপোর্টকে জানান।";

/**
 * `POST /admin/uploads/presigned-urls` lets the browser put a file straight into the bucket,
 * where its bytes can't be checked. Only private uploads (the product CSV import) may use it;
 * the private bucket is never served publicly. Without a bucket (medusa-config.ts) there is nowhere
 * to put it.
 */
export function privatePresignedOnly(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const access = (req.body as { access?: unknown } | undefined)?.access;
  if (access !== undefined && access !== "private") {
    res.status(400).json({
      type: "invalid_data",
      message: "Public files must be uploaded through /admin/uploads.",
    });
    return;
  }
  if (!process.env.S3_BUCKET) {
    res.status(400).json({ type: "invalid_data", message: IMPORT_NEEDS_STORAGE });
    return;
  }
  next();
}

/** Files are deleted in the media library, which refuses one that is in use (issue 1970). */
export function mediaLibraryDeletesOnly(_req: MedusaRequest, res: MedusaResponse) {
  res.status(403).json({ type: "not_allowed", message: "Delete files in the media library." });
}
