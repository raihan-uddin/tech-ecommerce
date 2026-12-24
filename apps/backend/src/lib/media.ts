import { randomUUID } from "node:crypto";
import path from "node:path";
import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { MEDIA_MODULE } from "../modules/media";
import type MediaModuleService from "../modules/media/service";
import {
  isPublicMediaUrl,
  MEDIA_PLACES,
  type ProductDocument,
  usageKey,
  type UsageRef,
} from "./media-places";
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

export const MAX_MEDIA_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB per image
export const MAX_MEDIA_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB per PDF
/**
 * Files and bytes per request. The request body ceiling is 30 MB (`MAX_MEDIA_BODY`), and base64
 * adds a third: 20 MB of files is about 27 MB of body, so four 5 MB images (or two 10 MB PDFs)
 * fit. The admin sends one file per request; this only bounds a direct API call.
 */
export const MAX_MEDIA_BATCH = 4;
export const MAX_MEDIA_REQUEST_BYTES = 20 * 1024 * 1024;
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

/** Case-insensitive search across filename, alt text (EN/BN), tags, URL, and "where used" titles. */
export function matchesMediaSearch(
  item: Pick<MediaRecord, "filename" | "url" | "alt" | "tags">,
  usedIn: readonly UsageRef[],
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (item.filename.toLowerCase().includes(q)) return true;
  if (item.url.toLowerCase().includes(q)) return true;
  if (item.alt?.en?.toLowerCase().includes(q)) return true;
  if (item.alt?.bn?.toLowerCase().includes(q)) return true;
  if (item.tags?.some((t) => t.toLowerCase().includes(q))) return true;
  if (
    usedIn.some(
      (u) =>
        u.title.toLowerCase().includes(q) ||
        (u.title_bn?.toLowerCase().includes(q) ?? false) ||
        (u.handle?.toLowerCase().includes(q) ?? false),
    )
  ) {
    return true;
  }
  return false;
}

type DiscoveredAsset = {
  url: string;
  thumbnail_url: string | null;
  source: MediaSource;
  filename: string;
  alt: AltText | null;
};

/**
 * Reads every place of MEDIA_PLACES (media-places.ts) into a live "where used" map, and discovers
 * public media the library does not have yet (loader product photos, staff product uploads, brand
 * logos, banners). A place that cannot be read throws: a file is never taken for unused, and so
 * deleted, because a read failed.
 */
export async function collectMediaUsage(container: MedusaContainer): Promise<{
  usageByUrl: Map<string, UsageRef[]>;
  discovered: Map<string, DiscoveredAsset>;
}> {
  const usageByUrl = new Map<string, UsageRef[]>();
  const discovered = new Map<string, DiscoveredAsset>();
  for (const read of Object.values(MEDIA_PLACES)) {
    for (const { url, ref, asset } of await read(container)) {
      if (!isPublicMediaUrl(url)) continue;
      const key = usageKey(url);
      const list = usageByUrl.get(key) ?? [];
      if (!list.some((u) => u.type === ref.type && u.id === ref.id)) {
        list.push(ref);
        usageByUrl.set(key, list);
      }
      if (asset && !discovered.has(url)) {
        discovered.set(url, {
          url,
          thumbnail_url: null,
          source: asset.source,
          filename: filenameFromUrl(url),
          alt: asset.alt ? { en: asset.alt } : null,
        });
      }
    }
  }
  return { usageByUrl, discovered };
}

/**
 * Sync any newly discovered public media URLs (existing loader product photos, brand logos,
 * banners) into `media_item` so they have stable ids, searchable metadata, and alt text.
 */
export async function syncDiscoveredMedia(
  container: MedusaContainer,
  discovered: Map<string, DiscoveredAsset>,
): Promise<MediaRecord[]> {
  const mediaService = container.resolve<MediaModuleService>(MEDIA_MODULE);
  const existing = (await mediaService.listMediaItems({}, { take: 20000 })) as MediaRecord[];
  const byUrl = new Set(existing.map((m) => m.url));
  const missing = [...discovered.values()].filter((d) => !byUrl.has(d.url));
  if (!missing.length) return existing;

  const rows = missing.map((d) => ({
    file_key: null,
    url: d.url,
    thumbnail_url: d.thumbnail_url,
    filename: d.filename,
    mime_type: mimeFromUrl(d.url),
    kind: "image",
    source: d.source,
    size_bytes: null,
    alt: d.alt as Record<string, unknown> | null,
    tags: [] as unknown as Record<string, unknown>,
    uploaded_by: null,
  }));
  const created: MediaRecord[] = [];
  // In chunks: one bad or concurrently inserted URL falls back to row by row for that chunk only.
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    try {
      created.push(...((await mediaService.createMediaItems(chunk)) as MediaRecord[]));
    } catch {
      for (const row of chunk) {
        try {
          created.push((await mediaService.createMediaItems(row)) as MediaRecord);
        } catch {
          // The same URL was inserted by a parallel request: it is in the table already.
        }
      }
    }
  }
  return [...existing, ...created];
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

/** Usage references for one media item (checks both url and thumbnail_url). */
export function usageForItem(
  item: Pick<MediaRecord, "url" | "thumbnail_url">,
  usageByUrl: Map<string, UsageRef[]>,
): UsageRef[] {
  const out: UsageRef[] = [];
  const seen = new Set<string>();
  for (const u of [item.url, item.thumbnail_url]) {
    if (!u) continue;
    for (const ref of usageByUrl.get(usageKey(u)) ?? []) {
      const k = `${ref.type}:${ref.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push(ref);
      }
    }
  }
  return out;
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

/** The library as the admin shows it: every item with where it is used, newest first. */
export async function listLibrary(
  container: MedusaContainer,
  filter: { q?: string; kind?: string; source?: string; mime?: string },
): Promise<MediaListEntry[]> {
  const { usageByUrl, discovered } = await collectMediaUsage(container);
  const all = await syncDiscoveredMedia(container, discovered);
  const entries = all.map((m) => ({ ...m, used_in: usageForItem(m, usageByUrl) }));
  const q = filter.q?.trim() ?? "";
  return entries
    .filter((m) => !filter.kind || m.kind === filter.kind)
    .filter((m) => !filter.source || m.source === filter.source)
    .filter((m) => !filter.mime || m.mime_type === filter.mime)
    .filter((m) => matchesMediaSearch(m, m.used_in, q))
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
}

/** One item with where it is used, or null. Synced first, so a loader photo has its row. */
export async function getLibraryItem(
  container: MedusaContainer,
  id: string,
): Promise<MediaListEntry | null> {
  const { usageByUrl, discovered } = await collectMediaUsage(container);
  const all = await syncDiscoveredMedia(container, discovered);
  const item = all.find((m) => m.id === id);
  return item ? { ...item, used_in: usageForItem(item, usageByUrl) } : null;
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
 * images that were added.
 */
export async function attachMediaToProduct(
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
