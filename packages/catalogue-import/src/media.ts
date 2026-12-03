// Product photos for R2 (#65): web sizes in AVIF, WebP and a JPEG fallback, deterministic object
// keys, and a manifest the backend loader attaches to products. Only photos already in the
// client's photo folders (visually checked) are used: this step never downloads anything.
import { createHash } from "node:crypto";
import type { MergedProduct } from "./merge.ts";

/** Widths for product cards, the gallery and zoom; never upscaled (seo-research §4.3). */
export const WIDTHS = [400, 800, 1200] as const;
export const FORMATS = ["avif", "webp", "jpg"] as const;
export type Format = (typeof FORMATS)[number];

export type ManifestFile = { key: string; format: Format; width: number; height: number };

export type ManifestImage = {
  rank: number;
  alt: string;
  /** The checked photo this was made from, and the first 16 hex of its SHA-256. */
  source: string;
  source_hash: string;
  /** For Medusa `images[].url`: the largest JPEG (works in feeds and order emails). */
  url_key: string;
  /** For Medusa `thumbnail`: the smallest JPEG. */
  thumbnail_key: string;
  files: ManifestFile[];
};

export type ManifestProduct = {
  erp_id: number;
  external_id: string;
  handle: string;
  images: ManifestImage[];
};

export type Manifest = { products: ManifestProduct[] };

export const sourceHash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/** Widths to make for a photo whose long edge is `longEdge`: no upscaling, no duplicates. */
export function widthsFor(longEdge: number): number[] {
  return [...new Set(WIDTHS.map((w) => Math.min(w, longEdge)))];
}

/**
 * `products/{handle}-{rank}-{hash8}-{width}.{ext}`: readable for image search, and a new source
 * photo gets a new key, so an immutable CDN cache never serves an old picture.
 */
export function objectKey(
  handle: string,
  rank: number,
  hash: string,
  width: number,
  format: Format,
): string {
  return `products/${handle}-${rank}-${hash.slice(0, 8)}-${width}.${format}`;
}

/** `{Brand} {Model} {category}` (#65), else the product name; never invented. */
export function altText(p: MergedProduct, categoryName: string): string {
  const brandModel = [p.brand?.name, p.model_number].filter(Boolean).join(" ");
  return brandModel && p.model_number ? `${brandModel} ${categoryName}` : p.name;
}

/** Products that get a photo: every product the loader creates (not excluded) with a local photo. */
export function productsWithPhotos(products: MergedProduct[]): MergedProduct[] {
  return products
    .filter((p) => p.status !== "excluded" && p.photo.local)
    .sort((a, b) => a.erp_id - b.erp_id);
}

/**
 * A product's photos in rank order: the main photo `<erp_id>.<ext>`, then the other angles saved
 * beside it as `<erp_id>-2.<ext>`, `<erp_id>-3.<ext>`… (`files`: the names in the main photo's folder).
 */
export function photoSources(local: string, files: string[]): string[] {
  const slash = local.lastIndexOf("/");
  const dir = local.slice(0, slash + 1);
  const stem = local.slice(slash + 1).replace(/\.[^.]+$/, "");
  const extras = files
    .map((f) => ({ f, m: /^(.+)-(\d+)\.[^.]+$/.exec(f) }))
    .filter((x) => x.m?.[1] === stem && Number(x.m[2]) >= 2)
    .sort((x, y) => Number(x.m![2]) - Number(y.m![2]));
  return [local, ...extras.map((x) => dir + x.f)];
}

/** Keys missing from the bucket, in manifest order (an upload re-run sends only these). */
export function missingKeys(manifest: Manifest, existing: Set<string>): ManifestFile[] {
  return manifest.products
    .flatMap((p) => p.images.flatMap((i) => i.files))
    .filter((f) => !existing.has(f.key));
}

export const CONTENT_TYPES: Record<Format, string> = {
  avif: "image/avif",
  webp: "image/webp",
  jpg: "image/jpeg",
};

/** The bucket, as the upload step needs it (R2 through the S3 API; a fake in tests). */
export type ObjectStore = {
  /** Every key under the prefix. */
  list(prefix: string): Promise<Set<string>>;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
};

/**
 * Upload the manifest's files that the bucket does not have yet. Keys change with the source
 * photo, so an existing key is never overwritten and a re-run uploads nothing.
 */
export async function uploadMissing(
  manifest: Manifest,
  store: ObjectStore,
  readFile: (key: string) => Uint8Array,
  dryRun: boolean,
): Promise<{ existing: number; uploaded: ManifestFile[] }> {
  const existing = await store.list("products/");
  const missing = missingKeys(manifest, existing);
  if (!dryRun) {
    for (const f of missing) await store.put(f.key, readFile(f.key), CONTENT_TYPES[f.format]);
  }
  return { existing: existing.size, uploaded: missing };
}
