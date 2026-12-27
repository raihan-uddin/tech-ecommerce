import { type CollectionBeforeOperationHook, FileUploadError } from "payload";
import sharp from "sharp";

/** An image of 40 million pixels takes about 120 MB when it is open. */
export const MAX_PIXELS = 40_000_000;

// By content, not by name or by what the request says. Payload refuses every other type itself.
const FORMATS = { jpeg: "jpeg", png: "png", webp: "webp", heif: "avif" } as const;
const OPTIONS = { jpeg: { quality: 90 }, png: {}, webp: { quality: 90 }, avif: { quality: 70 } };

/**
 * Every uploaded image is written anew before Payload sees it: upright, in sRGB and without its
 * metadata (EXIF, GPS). Payload does so too, but not with the crop dialog's "no change", which the
 * dialog sends with every upload: then it stores the file as it came.
 */
export const cleanImage: CollectionBeforeOperationHook = async ({
  operation,
  overrideAccess,
  req,
}) => {
  const { file } = req;
  if (!file || (operation !== "create" && operation !== "update")) return;
  // Payload checks the rights after this hook: no work for a visitor.
  if (!req.user && !overrideAccess) return;
  // Reads the header only.
  const meta = await sharp(file.data, { limitInputPixels: false })
    .metadata()
    .catch(() => null);
  if (!meta || !(meta.format in FORMATS)) return;
  if (meta.format === "heif" && meta.compression !== "av1") return;
  const format = FORMATS[meta.format as keyof typeof FORMATS];
  try {
    const data = await sharp(file.data, {
      limitInputPixels: MAX_PIXELS,
      animated: (meta.pages ?? 1) > 1,
    })
      .rotate()
      .toFormat(format, OPTIONS[format])
      .toBuffer();
    req.file = { ...file, data, size: data.length };
  } catch (err) {
    req.payload.logger.error({ err, msg: "CMS images: not readable, or over 40 million pixels" });
    throw new FileUploadError(req.t);
  }
};
