import { randomUUID } from "node:crypto";
import path from "node:path";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  generateEntityId,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";
import { MEDIA_MODULE } from "../modules/media";
import type MediaModuleService from "../modules/media/service";
import {
  isPublicMediaUrl,
  likePattern,
  type MediaHit,
  newProductPhotos,
  OTHER_PLACES,
  type ProductDocument,
  readProductMedia,
  usageKey,
  usageKeySql,
  type UsageRef,
} from "./media-places";
import { FILE_BUSY_MESSAGE } from "./price-margin-text";
import { photosChange, withFileLock, withNewPhotos } from "./product-photo-lock";
import { MAX_DOCUMENT_BYTES, MAX_IMAGE_BYTES, MAX_UPLOAD_REQUEST_BYTES } from "./upload-limits";
import { sniffImage, type ImageType } from "./upload-types";

export { extractBannerUrls, isPublicMediaUrl, productDocuments } from "./media-places";
export type { ProductDocument, UsageRef } from "./media-places";

/**
 * Media library core logic (issue 808):
 * - Server-side magic-byte validation for images (JPEG, PNG, WebP, AVIF only; no SVG/HTML/PDF).
 * - Generated storage keys (`media-<uuid>.<ext>`) so path traversal is impossible; original
 *   filename is sanitized and kept as metadata only.
 * - Live discovery and "where used" tracking across every place of media-places.ts.
 * - Delete guard: refuses deletion while a file is referenced anywhere.
 */

export const MAX_MEDIA_IMAGE_BYTES = MAX_IMAGE_BYTES; // 5 MB per image (upload-limits.ts)
export const MAX_MEDIA_DOCUMENT_BYTES = MAX_DOCUMENT_BYTES; // 10 MB per PDF
/**
 * Files and bytes per request. The request body ceiling is 30 MB (`MAX_MEDIA_BODY`), and base64
 * adds a third: 20 MB of files is about 27 MB of body, so four 5 MB images (or two 10 MB PDFs)
 * fit. The admin sends one file per request; this only bounds a direct API call.
 */
export const MAX_MEDIA_BATCH = 4;
export const MAX_MEDIA_REQUEST_BYTES = MAX_UPLOAD_REQUEST_BYTES;
export const MAX_MEDIA_BODY = "30mb";
export const MAX_DOCUMENTS_PER_PRODUCT = 10;

export const LIBRARY_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

export type MediaSource = "upload" | "product" | "banner" | "logo";
export type AltText = { en?: string; bn?: string };

export interface MediaRecord {
  id: string;
  file_key: string | null;
  url: string;
  thumbnail_url: string | null;
  filename: string;
  mime_type: string;
  kind: string;
  source: string;
  size_bytes: number | null;
  alt: AltText | null;
  tags: string[] | null;
  uploaded_by: string | null;
  created_at?: Date | string;
  updated_at?: Date | string;
}

export interface MediaListEntry extends MediaRecord {
  used_in: UsageRef[];
}

export class MediaValidationError extends Error {
  status: number;
  /** Extra facts for the API answer (for example where a file in use is used). */
  details?: Record<string, unknown>;
  constructor(message: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = "MediaValidationError";
    this.status = status;
    if (details) this.details = details;
  }
}

/** Sniff magic bytes and allow only JPEG, PNG, WebP, or AVIF (never SVG, HTML, GIF). */
export function sniffLibraryImage(buf: Buffer): ImageType | null {
  const detected = sniffImage(buf);
  if (!detected || !LIBRARY_IMAGE_MIMES.has(detected.mime)) return null;
  return detected;
}

/**
 * Whether `buf` is a real PDF we will serve from the public media host (issue 808): it starts with
 * `%PDF-1.x` or `%PDF-2.0` (no leading bytes, so a polyglot that starts as HTML or script is not
 * accepted), ends with `%%EOF` within the last 2 KB (a truncated or padded file is not), and does
 * not carry the actions a PDF uses to run code or open things: JavaScript, Launch, embedded
 * files, rich media. The scan reads the raw bytes, so it catches plain names, not ones hidden
 * inside compressed object streams: it is a guard, not a virus scan. Returns the reason, or null.
 */
export function pdfProblem(buf: Buffer): string | null {
  if (buf.length < 64) return "too small to be a PDF";
  if (!/^%PDF-(?:1\.[0-7]|2\.0)\r?\n/.test(buf.toString("latin1", 0, 12))) {
    return "does not start like a PDF";
  }
  if (!buf.toString("latin1", Math.max(0, buf.length - 2048)).includes("%%EOF")) {
    return "is cut off (no end-of-file marker)";
  }
  const text = buf.toString("latin1");
  for (const bad of ["/JavaScript", "/JS", "/Launch", "/EmbeddedFile", "/RichMedia"]) {
    // `/JS` must not match `/JSON`-like names inside text: require a delimiter after the name.
    const re = new RegExp(`${bad.replace("/", "\\/")}(?![A-Za-z0-9])`);
    if (re.test(text)) return `contains ${bad.slice(1)} content`;
  }
  return null;
}

/**
 * Sanitize an uploaded filename for metadata display only (never used for storage path).
 * Strips path separators, traversal segments, and control characters; enforces verified extension.
 */
export function sanitizeFilename(raw: string, ext: string): string {
  const base = path.posix
    .basename(String(raw || "image").replace(/\\/g, "/"))
    .replace(/\p{Cc}/gu, "")
    .replace(/\.{2,}/g, ".")
    .trim();
  const stem = base
    .replace(/\.[^.]*$/, "")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .replace(/^[._ -]+|[._ -]+$/g, "")
    .slice(0, 100);
  return `${stem || "image"}.${ext}`;
}

/** Generate a safe, flat storage key with no directory segments or user-controlled path. */
export function generatedStorageKey(ext: string): string {
  return `media-${randomUUID()}.${ext}`;
}

/** Infer MIME type from a known URL extension for synced loader/banner/logo assets. */
export function mimeFromUrl(url: string): string {
  const clean = url.split(/[?#]/)[0]!.toLowerCase();
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".avif")) return "image/avif";
  return "image/jpeg";
}

/** Display filename derived from a URL path. */
export function filenameFromUrl(url: string): string {
  let pathname = url.split(/[?#]/)[0]!;
  try {
    pathname = new URL(url).pathname;
  } catch {
    // A root-relative path: use it as it is.
  }
  const base = path.posix.basename(pathname);
  return base ? base.slice(0, 120) : "image.jpg";
}

export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    const t = raw.trim().slice(0, 48);
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= 20) break;
  }
  return out;
}

export function normalizeAlt(alt: unknown): AltText | null {
  if (!alt || typeof alt !== "object" || Array.isArray(alt)) return null;
  const a = alt as Record<string, unknown>;
  const en = typeof a.en === "string" ? a.en.trim().slice(0, 200) : "";
  const bn = typeof a.bn === "string" ? a.bn.trim().slice(0, 200) : "";
  if (!en && !bn) return null;
  return { ...(en ? { en } : {}), ...(bn ? { bn } : {}) };
}

const named = (ref: UsageRef, q: string) =>
  [ref.title, ref.title_bn, ref.handle].some((name) => name?.toLowerCase().includes(q));

/**
 * What every place but products uses (`OTHER_PLACES`). A place that cannot be read throws: a file
 * is never taken for unused, and so deleted, because a read failed.
 */
async function otherHits(container: MedusaContainer): Promise<MediaHit[]> {
  const hits: MediaHit[] = [];
  for (const read of Object.values(OTHER_PLACES)) hits.push(...(await read(container)));
  return hits.filter((h) => isPublicMediaUrl(h.url));
}

/** The items with where each is used. `others`: what `otherHits` answered. */
export async function withUsage(
  container: MedusaContainer,
  items: MediaRecord[],
  others: MediaHit[],
): Promise<MediaListEntry[]> {
  const names = [...new Set(items.map((i) => usageKey(i.url)))];
  const usedBy = new Map<string, UsageRef[]>(names.map((n) => [n, []]));
  for (const { url, ref } of [...(await readProductMedia(container, { names })), ...others]) {
    const list = usedBy.get(usageKey(url));
    if (list && !list.some((u) => u.type === ref.type && u.id === ref.id)) list.push(ref);
  }
  return items.map((i) => ({ ...i, used_in: usedBy.get(usageKey(i.url))! }));
}

/**
 * Adds public media the library does not have yet (loader product photos, uploads in Medusa's own
 * product editor, brand logos, banners), so it has a stable id, searchable metadata and alt text.
 */
async function addNewMedia(container: MedusaContainer, others: MediaHit[]): Promise<void> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const found = new Map<string, { source: MediaSource; alt?: string | null }>();
  for (const { url, asset } of others) if (asset && !found.has(url)) found.set(url, asset);
  const known: { url: string }[] = await pg("media_item")
    .select("url")
    .whereNull("deleted_at")
    .whereIn("url", [...found.keys()]);
  for (const { url } of known) found.delete(url);
  for (const { url, alt } of await newProductPhotos(container)) {
    if (isPublicMediaUrl(url)) found.set(url, { source: "product", alt });
  }
  const rows = [...found].map(([url, { source, alt }]) => ({
    id: generateEntityId(undefined, "med"),
    url,
    filename: filenameFromUrl(url),
    mime_type: mimeFromUrl(url),
    kind: "image",
    source,
    alt: alt ? JSON.stringify({ en: alt }) : null,
    tags: "[]",
  }));
  for (let i = 0; i < rows.length; i += 1000) {
    // The same address added by a parallel request: it is in the table already.
    await pg("media_item")
      .insert(rows.slice(i, i + 1000))
      .onConflict()
      .ignore();
  }
}

export interface UploadInputFile {
  filename: string;
  buffer: Buffer;
  alt?: AltText;
  tags?: string[];
}

/**
 * Validate and upload one or more files to the public file provider (R2 in prod, local in dev),
 * storing generated keys only and recording metadata in `media_item`. A file is an image
 * (JPEG, PNG, WebP or AVIF, up to 5 MB) or a PDF document (up to 10 MB), told by its bytes.
 */
export async function uploadLibraryFiles(
  container: MedusaContainer,
  files: UploadInputFile[],
  actorUserId: string | null,
): Promise<MediaRecord[]> {
  if (!files.length) {
    throw new MediaValidationError("Select at least one file to upload.", 400);
  }
  if (files.length > MAX_MEDIA_BATCH) {
    throw new MediaValidationError(`Upload at most ${MAX_MEDIA_BATCH} files at a time.`, 400);
  }
  if (files.reduce((n, f) => n + (f.buffer?.length ?? 0), 0) > MAX_MEDIA_REQUEST_BYTES) {
    throw new MediaValidationError(
      `Upload at most ${MAX_MEDIA_REQUEST_BYTES / (1024 * 1024)} MB at a time.`,
      400,
    );
  }

  // Validate every file before storing any of them.
  const validated = files.map((f) => {
    const name = f.filename || "upload";
    if (!Buffer.isBuffer(f.buffer) || f.buffer.length === 0) {
      throw new MediaValidationError(`File "${name}" is empty.`, 400);
    }
    const image = sniffLibraryImage(f.buffer);
    let detected: { mime: string; ext: string; kind: "image" | "document" };
    if (image) {
      if (f.buffer.length > MAX_MEDIA_IMAGE_BYTES) {
        throw new MediaValidationError(
          `File "${name}" exceeds the ${MAX_MEDIA_IMAGE_BYTES / (1024 * 1024)} MB limit.`,
          400,
        );
      }
      detected = { ...image, kind: "image" };
    } else if (f.buffer.toString("latin1", 0, 5) === "%PDF-") {
      if (f.buffer.length > MAX_MEDIA_DOCUMENT_BYTES) {
        throw new MediaValidationError(
          `File "${name}" exceeds the ${MAX_MEDIA_DOCUMENT_BYTES / (1024 * 1024)} MB limit.`,
          400,
        );
      }
      const problem = pdfProblem(f.buffer);
      if (problem) {
        throw new MediaValidationError(`File "${name}" is not a usable PDF: it ${problem}.`, 400);
      }
      detected = { mime: "application/pdf", ext: "pdf", kind: "document" };
    } else {
      throw new MediaValidationError(
        `File "${name}" is not a valid JPEG, PNG, WebP or AVIF image or PDF document.`,
        400,
      );
    }
    return {
      filename: sanitizeFilename(f.filename, detected.ext),
      storageKey: generatedStorageKey(detected.ext),
      mime: detected.mime,
      kind: detected.kind,
      buffer: f.buffer,
      alt: detected.kind === "image" ? normalizeAlt(f.alt) : null,
      tags: normalizeTags(f.tags),
    };
  });

  const fileService = container.resolve(Modules.FILE);
  const uploaded = await fileService.createFiles(
    validated.map((v) => ({
      filename: v.storageKey,
      mimeType: v.mime,
      content: v.buffer.toString("base64"),
      access: "public" as const,
    })),
  );

  const mediaService = container.resolve<MediaModuleService>(MEDIA_MODULE);
  const created: MediaRecord[] = [];
  for (let i = 0; i < validated.length; i++) {
    const v = validated[i]!;
    const stored = uploaded[i]!;
    if (!isPublicMediaUrl(stored.url)) {
      throw new MediaValidationError("Uploaded file did not produce a public URL.", 500);
    }
    const row = (await mediaService.createMediaItems({
      file_key: stored.id,
      url: stored.url,
      thumbnail_url: null,
      filename: v.filename,
      mime_type: v.mime,
      kind: v.kind,
      source: "upload",
      size_bytes: v.buffer.length,
      alt: v.alt as Record<string, unknown> | null,
      tags: v.tags as unknown as Record<string, unknown>,
      uploaded_by: actorUserId,
    })) as MediaRecord;
    created.push(row);
  }
  return created;
}

/**
 * Decodes the base64 `content` of an upload. Strict: only base64 characters, and the size is
 * checked before decoding so a huge string is refused without building the buffer.
 */
export function decodeUploadContent(content: unknown, name: string): Buffer {
  if (typeof content !== "string" || !content) {
    throw new MediaValidationError(`File "${name || "upload"}" is empty.`, 400);
  }
  // The larger of the two limits (a PDF); the per-type limit is checked after the type is known.
  if (content.length > Math.ceil((MAX_MEDIA_DOCUMENT_BYTES * 4) / 3) + 8) {
    throw new MediaValidationError(
      `File "${name || "upload"}" exceeds the ${MAX_MEDIA_DOCUMENT_BYTES / (1024 * 1024)} MB limit.`,
      400,
    );
  }
  // Not a regular expression: matching one over a multi-megabyte string can overflow the stack.
  // Decoding and encoding again gives the same text only for canonical base64 (no spaces, line
  // breaks or stray characters), which is what the admin sends.
  const bytes = Buffer.from(content, "base64");
  if (bytes.toString("base64") !== content) {
    throw new MediaValidationError(`File "${name || "upload"}" is not valid base64.`, 400);
  }
  return bytes;
}

const COLUMNS = [
  "id",
  "file_key",
  "url",
  "thumbnail_url",
  "filename",
  "mime_type",
  "kind",
  "source",
  "size_bytes",
  "alt",
  "tags",
  "uploaded_by",
  "created_at",
  "updated_at",
];

/** One page of the library as the admin shows it, newest first, each item with where it is used. */
export async function listLibrary(
  container: MedusaContainer,
  filter: { q?: string; kind?: string; source?: string; mime?: string },
  page: { limit: number; offset: number },
): Promise<{ items: MediaListEntry[]; count: number }> {
  const others = await otherHits(container);
  await addNewMedia(container, others);

  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const found = pg("media_item").whereNull("deleted_at");
  if (filter.kind) found.where("kind", filter.kind);
  if (filter.source) found.where("source", filter.source);
  if (filter.mime) found.where("mime_type", filter.mime);
  // Search: the file's name, address, alt text and tags, and the names of what uses it.
  const q = filter.q?.trim().toLowerCase();
  if (q) {
    const users = [
      ...(await readProductMedia(container, { text: q })),
      ...others.filter((h) => named(h.ref, q)),
    ];
    const names = [...new Set(users.map((h) => usageKey(h.url)))];
    found.whereRaw(
      `(filename ilike :like or url ilike :like or alt->>'en' ilike :like or alt->>'bn' ilike :like
        or exists (select 1 from jsonb_array_elements_text(
          case when jsonb_typeof(tags) = 'array' then tags end) tag where tag ilike :like)
        or ${usageKeySql("url")} = any(:names))`,
      { like: likePattern(q), names },
    );
  }
  const [total] = await found.clone().count({ count: "*" });
  const items: MediaRecord[] = await found
    .select(COLUMNS)
    .orderBy([
      { column: "created_at", order: "desc" },
      { column: "id", order: "desc" },
    ])
    .limit(page.limit)
    .offset(page.offset);
  return { items: await withUsage(container, items, others), count: Number(total!.count) };
}

/** One item with where it is used, or null. */
export async function getLibraryItem(
  container: MedusaContainer,
  id: string,
): Promise<MediaListEntry | null> {
  const [item] = (await container
    .resolve<MediaModuleService>(MEDIA_MODULE)
    .listMediaItems({ id }, { take: 1 })) as MediaRecord[];
  if (!item) return null;
  return (await withUsage(container, [item], await otherHits(container)))[0]!;
}

/**
 * Deletes a library item and, when the library stored the file, the file itself. Refused (409)
 * while any place of media-places.ts still uses it (decided on the live data, not on the
 * list the admin saw earlier).
 */
export async function deleteLibraryItem(
  container: MedusaContainer,
  id: string,
): Promise<MediaRecord> {
  const [file] = await container
    .resolve<MediaModuleService>(MEDIA_MODULE)
    .listMediaItems({ id }, { select: ["id", "url"], take: 1 });
  if (!file) throw new MediaValidationError("This file is not in the library.", 404);
  // Nobody adds it to a product between the look and the delete (issue 2489).
  return withFileLock(
    container,
    [usageKey(file.url)],
    () => deleteUnused(container, id),
    FILE_BUSY_MESSAGE,
  );
}

async function deleteUnused(container: MedusaContainer, id: string): Promise<MediaRecord> {
  const item = await getLibraryItem(container, id);
  if (!item) throw new MediaValidationError("This file is not in the library.", 404);
  if (item.used_in.length) {
    throw new MediaValidationError(
      `This file is used in ${item.used_in.length} place(s). Remove it there first.`,
      409,
      { used_in: item.used_in },
    );
  }
  const mediaService = container.resolve<MediaModuleService>(MEDIA_MODULE);
  await mediaService.deleteMediaItems(id);
  if (item.file_key) {
    try {
      await container.resolve(Modules.FILE).deleteFiles(item.file_key);
    } catch {
      // The row is gone and nothing uses the file; a leftover object in the bucket is harmless.
    }
  }
  return {
    id: item.id,
    file_key: item.file_key,
    url: item.url,
    thumbnail_url: item.thumbnail_url,
    filename: item.filename,
    mime_type: item.mime_type,
    kind: item.kind,
    source: item.source,
    size_bytes: item.size_bytes,
    alt: item.alt,
    tags: item.tags,
    uploaded_by: item.uploaded_by,
  };
}

/**
 * Adds library images to a product's photos, after the ones it has, skipping any it already
 * shows. The first image also becomes the thumbnail when the product has none. Returns the
 * images that were added. Reads and writes under the product's photo lock, so a photo added at the
 * same moment is kept.
 */
export const attachMediaToProduct = async (
  container: MedusaContainer,
  productId: string,
  mediaIds: string[],
) => {
  const files = await container
    .resolve<MediaModuleService>(MEDIA_MODULE)
    .listMediaItems({ id: mediaIds }, { select: ["id", "url"] });
  return withNewPhotos(container, [{ id: productId, urls: files.map((f) => f.url) }], () =>
    addPhotos(container, productId, mediaIds),
  );
};

async function addPhotos(
  container: MedusaContainer,
  productId: string,
  mediaIds: string[],
): Promise<{
  product: { id: string; title: string; handle: string | null };
  added: MediaRecord[];
}> {
  const productService = container.resolve(Modules.PRODUCT);
  const [product] = await productService.listProducts(
    { id: productId },
    { relations: ["images"], select: ["id", "title", "handle", "thumbnail"] },
  );
  if (!product) throw new MediaValidationError("Product not found.", 404);
  const mediaService = container.resolve<MediaModuleService>(MEDIA_MODULE);
  const items = (await mediaService.listMediaItems({ id: mediaIds })) as MediaRecord[];
  const byId = new Map(items.map((m) => [m.id, m]));
  const missing = mediaIds.filter((id) => !byId.has(id));
  if (missing.length) throw new MediaValidationError("A selected file is not in the library.", 404);
  const picked = mediaIds.map((id) => byId.get(id)!);
  for (const m of picked) {
    if (m.kind !== "image" || !isPublicMediaUrl(m.url)) {
      throw new MediaValidationError("Only public library images can be added to a product.", 400);
    }
  }
  const have = [...(product.images ?? [])].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const haveUrls = new Set(have.map((i) => i.url));
  const added = picked.filter((m) => !haveUrls.has(m.url));
  if (!added.length) return { product, added };
  const { updateProductsWorkflow } = await import("@medusajs/medusa/core-flows");
  await photosChange(container, [productId]);
  await updateProductsWorkflow(container).run({
    input: {
      selector: { id: productId },
      update: {
        images: [
          ...have.map((i) => ({ id: i.id, url: i.url })),
          ...added.map((m) => ({ url: m.url })),
        ],
        ...(product.thumbnail ? {} : { thumbnail: (have[0]?.url ?? added[0]!.url) as string }),
      },
    },
  });
  return { product, added };
}

/**
 * The API error for a library refusal: 404 or 400. Anything else is rethrown. (409, a file in
 * use, is answered by the route itself: Medusa words its own conflict error as an idempotency
 * problem.)
 */
export function mediaHttpError(err: unknown): unknown {
  if (!(err instanceof MediaValidationError)) return err;
  const type = err.status === 404 ? MedusaError.Types.NOT_FOUND : MedusaError.Types.INVALID_DATA;
  return new MedusaError(type, err.message);
}

/** A display title from a file name: "DS-2CD2143G2 datasheet.pdf" becomes "DS-2CD2143G2 datasheet". */
export function titleFromFilename(filename: string): string {
  return (
    filename
      .replace(/\.[^.]*$/, "")
      .replace(/[_]+/g, " ")
      .trim()
      .slice(0, 100) || "Document"
  );
}

export type DocumentInput = { media_id: string; title?: { en?: string; bn?: string } };

/**
 * The `metadata.documents` entries for a product from the chosen library documents, in order. The
 * address, size and file come from the library row, never from the request, so only a PDF the
 * library holds (and serves publicly) can be attached. A missing English title becomes the file
 * name. Refuses unknown files, images, repeats and more than `MAX_DOCUMENTS_PER_PRODUCT`.
 */
export async function buildDocumentEntries(
  container: MedusaContainer,
  inputs: DocumentInput[],
): Promise<ProductDocument[]> {
  if (inputs.length > MAX_DOCUMENTS_PER_PRODUCT) {
    throw new MediaValidationError(
      `A product can show at most ${MAX_DOCUMENTS_PER_PRODUCT} documents.`,
      400,
    );
  }
  if (new Set(inputs.map((i) => i.media_id)).size !== inputs.length) {
    throw new MediaValidationError("The same document is listed twice.", 400);
  }
  if (!inputs.length) return [];
  const mediaService = container.resolve<MediaModuleService>(MEDIA_MODULE);
  const rows = (await mediaService.listMediaItems({
    id: inputs.map((i) => i.media_id),
  })) as MediaRecord[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  return inputs.map((i) => {
    const row = byId.get(i.media_id);
    if (!row) throw new MediaValidationError("A selected document is not in the library.", 404);
    if (
      row.kind !== "document" ||
      row.mime_type !== "application/pdf" ||
      !isPublicMediaUrl(row.url)
    ) {
      throw new MediaValidationError("Only public PDF documents can be attached.", 400);
    }
    const en = i.title?.en?.trim().slice(0, 100) || titleFromFilename(row.filename);
    const bn = i.title?.bn?.trim().slice(0, 100);
    return {
      media_id: row.id,
      url: row.url,
      title: { en, ...(bn ? { bn } : {}) },
      size_bytes: row.size_bytes,
    };
  });
}
