import type { CollectionConfig } from "payload";
import { anyone, contentPublish, contentWrite } from "../access.ts";
import { revalidateContent, revalidateContentDelete } from "../revalidate-content.ts";

// Images for posts and authors (#583). In development files go to apps/storefront/media
// (git-ignored); with R2 configured (payload.config.ts) they go to the CMS's own bucket. Sizes are
// made once at upload with sharp; next/image does the rest at delivery. Every upload is decoded
// and re-encoded (constructorOptions), which drops EXIF/GPS data, and an image over 40 million
// pixels is refused before it is decoded (a small file can unpack to gigabytes).
export const MAX_PIXELS = 40_000_000;

export const Media: CollectionConfig = {
  slug: "media",
  labels: { singular: "Image", plural: "Images" },
  admin: { group: "Content" },
  access: { read: anyone, create: contentWrite, update: contentPublish, delete: contentPublish },
  hooks: { afterChange: [revalidateContent], afterDelete: [revalidateContentDelete] },
  upload: {
    staticDir: "media",
    mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/avif"],
    constructorOptions: { limitInputPixels: MAX_PIXELS },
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
      // Required in English; Bangla is optional (#583).
      name: "alt",
      type: "text",
      localized: true,
      validate: (value: unknown, { req }: { req: { locale?: string | null } }) =>
        req.locale !== "en" || (typeof value === "string" && value.trim() !== "")
          ? true
          : "Alt text is required",
    },
  ],
};
