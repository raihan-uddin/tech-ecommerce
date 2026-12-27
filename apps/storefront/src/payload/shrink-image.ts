import {
  APIError,
  type CollectionBeforeOperationHook,
  FileUploadError,
  type PayloadRequest,
} from "payload";
import sharp, { type Metadata } from "sharp";
import { bilingual, say } from "../lib/cms/admin-text.ts";
import { can } from "./access.ts";

// Every uploaded image is made smaller before Payload works on it (issue 2028). Payload makes the
// sizes from the original, with its database transaction open: a large image took over a minute.
// The result is WebP, upright, in sRGB and without metadata (EXIF, GPS). AVIF is accepted, but takes
// far too long to write.

/** A phone photo has 12, or 48 to 50, million pixels. */
export const MAX_MEGAPIXELS = 52;
/** sharp unpacks an AVIF image as a whole: 350 MB at 16 megapixels, 950 MB at 50. */
export const MAX_AVIF_MEGAPIXELS = 13;
/** The largest size the shop asks for is 1600 wide (collections/media.ts). */
export const MAX_SIDE = 2560;

const tooLarge = bilingual(
  `The image is too large: at most ${MAX_MEGAPIXELS} megapixels. Reduce its width and height, then try again.`,
  `ছবিটি বেশি বড়: সর্বোচ্চ ${MAX_MEGAPIXELS} মেগাপিক্সেল। ছবির প্রস্থ ও উচ্চতা কমিয়ে আবার চেষ্টা করুন।`,
);
const avifTooLarge = bilingual(
  `This image is too large for an AVIF file: at most ${MAX_AVIF_MEGAPIXELS} megapixels. Save it as JPEG, or reduce its width and height, then try again.`,
  `AVIF ফাইলের জন্য ছবিটি বেশি বড়: সর্বোচ্চ ${MAX_AVIF_MEGAPIXELS} মেগাপিক্সেল। ছবিটি JPEG হিসেবে সেভ করে, অথবা এর প্রস্থ ও উচ্চতা কমিয়ে আবার চেষ্টা করুন।`,
);

let last: Promise<unknown> = Promise.resolve();
/**
 * One image at a time: the CMS container has 1 GB. A waiting upload keeps one of the CMS's five
 * database connections: with five uploads at once a page save waited 0.9 s, with eight 5 s.
 */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work);
  last = mine.catch(() => undefined);
  return mine;
}

/** What the crop dialog sends with an upload: a corner in percent, a size in pixels. */
type Edits = { widthInPixels?: unknown; heightInPixels?: unknown };

function scaleCrop(req: PayloadRequest, across: number, down: number) {
  const edits = req.query?.uploadEdits as Edits | undefined;
  if (!edits || typeof edits !== "object" || (across === 1 && down === 1)) return;
  const scaled = (pixels: unknown, scale: number) =>
    pixels === undefined ? undefined : Math.max(1, Math.round(Number(pixels) * scale));
  req.query = {
    ...req.query,
    uploadEdits: {
      ...edits,
      widthInPixels: scaled(edits.widthInPixels, across),
      heightInPixels: scaled(edits.heightInPixels, down),
    },
  };
}

export const shrinkImage: CollectionBeforeOperationHook = async ({
  operation,
  overrideAccess,
  req,
}) => {
  const { file } = req;
  if (!file || (operation !== "create" && operation !== "update")) return;
  // Payload checks the rights after this hook: no work for somebody who may not add images.
  if (!overrideAccess && !can(req.user, "content.edit")) return;
  // Only reads the header.
  const meta: Metadata | null = await sharp(file.data, { limitInputPixels: false })
    .metadata()
    .catch(() => null);
  const avif = meta?.format === "heif" && meta.compression === "av1";
  // Payload refuses every other type itself.
  if (!meta || !(avif || ["jpeg", "png", "webp"].includes(meta.format))) return;
  // `height` is one frame's; an animation has `pages` of them.
  const pixels = meta.width * meta.height * (meta.pages ?? 1);
  if (pixels > MAX_MEGAPIXELS * 1e6) throw new APIError(say(req, tooLarge), 400, undefined, true);
  if (avif && pixels > MAX_AVIF_MEGAPIXELS * 1e6)
    throw new APIError(say(req, avifTooLarge), 400, undefined, true);

  const { data, info } = await inTurn(() =>
    sharp(file.data, {
      limitInputPixels: MAX_MEGAPIXELS * 1e6,
      animated: (meta.pages ?? 1) > 1,
    })
      .rotate() // as the camera was held
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 90 })
      .timeout({ seconds: 60 }) // the others wait for this one
      .toBuffer({ resolveWithObject: true }),
  ).catch((err: unknown) => {
    req.payload.logger.error({ err, msg: "CMS images: not readable" });
    throw new FileUploadError(req.t);
  });
  // Orientation 5 to 8: the camera was held on its side.
  const [width, height] =
    (meta.orientation ?? 1) >= 5 ? [meta.height, meta.width] : [meta.width, meta.height];
  scaleCrop(req, info.width / width, (info.pageHeight ?? info.height) / height);
  // The same object, not a copy: Payload also keeps it in `req.files`, and with it the original.
  Object.assign(file, {
    data,
    size: data.length,
    mimetype: "image/webp",
    name: `${file.name.replace(/\.[^.]*$/, "")}.webp`,
  });
};
