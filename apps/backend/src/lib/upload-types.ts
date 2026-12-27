import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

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

/** After Medusa's multer on `POST /admin/uploads`: refuse non-images, fix type and name. */
export function imageUploadsOnly(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const files = ((req as { files?: unknown }).files ?? []) as MulterFile[];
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
