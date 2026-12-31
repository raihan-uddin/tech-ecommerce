import { stateOf } from "./api-state.ts";

/**
 * The product's photos (issue 2315): what the card reads, the checks it makes before an upload,
 * and the bodies it sends. The API decides everything else: rights, the file's real type (by its
 * bytes), the activity log and the media library.
 */

/** What the API takes on `POST /admin/uploads` (upload-types.ts), and the media library's size. */
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"];
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/** One read for the card: the order, the main photo and the "No real photo yet" flag. */
export const PHOTO_FIELDS = "id,updated_at,thumbnail,images.id,images.url,images.rank,metadata";

export type PhotoProduct = {
  id: string;
  updated_at: string;
  thumbnail: string | null;
  images?: { id: string; url: string; rank?: number | null }[] | null;
  metadata?: Record<string, unknown> | null;
};

/** A photo on the product. `id` is missing only for a thumbnail that is not among the images. */
export type Photo = { id?: string; url: string };

/** The photos in their saved order. A product with only a thumbnail shows that one. */
export function photosOf(product: PhotoProduct): Photo[] {
  const images = [...(product.images ?? [])].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  if (images.length) return images.map(({ id, url }) => ({ id, url }));
  return product.thumbnail ? [{ url: product.thumbnail }] : [];
}

/** `metadata.needs_photo`: the shop shows the placeholder whatever photos there are (#297). */
export const needsPhoto = (product: PhotoProduct): boolean =>
  product.metadata?.needs_photo === true;

/** Why a file is refused before it is sent, or null. The API checks the bytes again. */
export function photoProblem(file: { type: string; size: number }): "type" | "size" | null {
  if (!PHOTO_TYPES.includes(file.type.toLowerCase())) return "type";
  if (file.size > PHOTO_MAX_BYTES) return "size";
  return null;
}

/** Why an upload or a save failed, in the card's words. `0` is no answer at all. */
export type UploadFailure = "type" | "size" | ReturnType<typeof stateOf>;

export function uploadFailure(status: number): UploadFailure {
  if (status === 0) return "unavailable";
  if (status === 413) return "size";
  // The API read the bytes and found no allowed image.
  if (status === 400 || status === 415) return "type";
  return stateOf(status);
}

/** `list` with the item at `from` moved to `to`. */
export function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
    return [...list];
  }
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item!);
  return out;
}

export const sameOrder = (a: readonly Photo[], b: readonly Photo[]): boolean =>
  a.length === b.length && a.every((p, i) => p.url === b[i]!.url && p.id === b[i]!.id);

const image = ({ id, url }: Photo) => (id ? { id, url } : { url });

/**
 * The new order, for core `POST /admin/products/:id` as the Medusa admin's "Edit images" sends
 * it: the list sets each image's rank, and the first one becomes the thumbnail (the main photo).
 * A removed image leaves the product only; the file and its library entry stay.
 */
export function orderBody(photos: readonly Photo[]) {
  return { images: photos.map(image), thumbnail: photos[0]?.url ?? null };
}

/** A new photo goes last; the main photo stays, or the new one is it when there was none. */
export function appendBody(product: PhotoProduct, url: string) {
  const photos = [...photosOf(product), { url }];
  return {
    images: photos.map(image),
    ...(product.thumbnail ? {} : { thumbnail: photos[0]!.url }),
  };
}
