import { model } from "@medusajs/framework/utils";

/**
 * Public media library entry (issue 808): product photos (loader + staff uploads), banners,
 * logos and (PR 2) public product documents. Files are stored under generated keys in the
 * configured file provider (local in dev, R2 public bucket in prod); the original filename is
 * kept as metadata only.
 */
export const MediaItem = model.define("media_item", {
  id: model.id({ prefix: "med" }).primaryKey(),
  /** Provider storage key (for deletion); null for externally imported URLs. */
  file_key: model.text().nullable(),
  /** Public URL served to the storefront and admin. Unique among active items. */
  url: model.text().unique(),
  /** Optional smaller thumbnail URL (e.g. 400 px loader variant). */
  thumbnail_url: model.text().nullable(),
  /** Sanitized original display filename (metadata only, never a storage path). */
  filename: model.text(),
  /** Verified MIME type sniffed from magic bytes (e.g. image/jpeg, image/png, image/webp, image/avif). */
  mime_type: model.text(),
  /** "image" (PR 1) or "document" (PR 2). */
  kind: model.text().default("image").index(),
  /** Where it came from: "upload" | "product" | "banner" | "logo". */
  source: model.text().default("upload"),
  /** File size in bytes when known. */
  size_bytes: model.number().nullable(),
  /** Bilingual alt text: { en?: string, bn?: string }. */
  alt: model.json().nullable(),
  /** Searchable tags: string[]. */
  tags: model.json().nullable(),
  /** Staff user id who uploaded it; null for synced loader/banner/logo assets. */
  uploaded_by: model.text().nullable(),
});
