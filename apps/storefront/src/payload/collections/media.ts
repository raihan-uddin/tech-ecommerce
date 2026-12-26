import type { CollectionConfig, TextFieldSingleValidation } from "payload";
import { bilingual, say } from "../../lib/cms/admin-text.ts";
import { anyone, contentPublish, contentWrite } from "../access.ts";
import { cleanImage, MAX_PIXELS } from "../clean-image.ts";
import { revalidateContent, revalidateContentDelete } from "../revalidate-content.ts";

// Images for posts and authors (#583). In development files go to apps/storefront/media
// (git-ignored); with R2 configured (payload.config.ts) they go to the CMS's own bucket. Sizes are
// made once at upload with sharp; next/image does the rest at delivery. Every upload is re-encoded
// first, which drops EXIF/GPS data (payload/clean-image.ts), and an image over 40 million pixels
// is refused before it is decoded (a small file can unpack to gigabytes).

const filled = (value: unknown) => typeof value === "string" && value.trim() !== "";

export const altRequired: TextFieldSingleValidation = async (value, { id, req }) => {
  if (filled(value)) return true;
  if (req.locale === "bn" && id !== undefined) {
    const en = await req.payload.findByID({
      collection: "media",
      id,
      locale: "en",
      depth: 0,
      select: { alt: true },
      // The transaction only: Payload would switch a shared `req` to English for the save too.
      req: { transactionID: req.transactionID },
    });
    if (filled(en.alt)) return true;
  }
  return say(req, bilingual("Alt text is required", "অল্ট টেক্সট (ছবির বর্ণনা) লিখুন"));
};

export const Media: CollectionConfig = {
  slug: "media",
  labels: { singular: bilingual("Image", "ছবি"), plural: bilingual("Images", "ছবি") },
  admin: { group: bilingual("Content", "কনটেন্ট") },
  access: { read: anyone, create: contentWrite, update: contentPublish, delete: contentPublish },
  // Every image has its own alt text. The storage plugin also cannot save the files of several
  // images in one request (payload/image-files.ts). Deleting several still works.
  disableBulkEdit: true,
  hooks: {
    beforeOperation: [cleanImage],
    afterChange: [revalidateContent],
    afterDelete: [revalidateContentDelete],
  },
  upload: {
    staticDir: "media",
    mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/avif"],
    constructorOptions: { limitInputPixels: MAX_PIXELS },
    // Files only: the server never fetches an image from an address someone typed.
    pasteURL: false,
    imageSizes: [
      { name: "thumbnail", width: 400 },
      { name: "card", width: 800 },
      { name: "wide", width: 1600 },
    ],
    adminThumbnail: "thumbnail",
    focalPoint: true,
  },
  fields: [
    {
      // Every image has alt text (#583). English is required. Bangla is optional once English is
      // written: a save in Bangla with no alt is refused only while the image has no English alt
      // (a first upload made in Bangla). The shop shows the page's language, else the other one
      // (lib/cms/present.ts `picture`), so /bn falls back to the English alt.
      name: "alt",
      label: bilingual("Alt", "অল্ট টেক্সট (ছবির বর্ণনা)"),
      type: "text",
      localized: true,
      validate: altRequired,
    },
  ],
};
