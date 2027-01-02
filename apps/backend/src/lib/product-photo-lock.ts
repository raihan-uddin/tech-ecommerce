import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { isGeneratedName, usageKey, usageKeySql } from "./media-places";
import {
  PHOTO_FILE_BUSY_MESSAGE,
  PHOTO_DELETED_MESSAGE,
  PHOTOS_BUSY_MESSAGE,
} from "./price-margin-text";
import { withLocks } from "./stock-lock";
import { untilAnswered } from "./stock-lock-middleware";

/** Nothing was written (409, as StockBusyError): the lock is taken, or a photo is gone. */
class PhotoError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
  /** For the new admin, which has its own words (`handleError` sends it). */
  constructor(
    message: string,
    readonly code?: "photo_file_busy" | "photo_deleted",
  ) {
    super(message);
  }
}

/**
 * Runs `job` while holding these products' photo lock (issue 2480). Medusa stores a product's photos as one
 * list, so a job that adds to them reads the list and writes it back whole: do both in here. Every
 * save of a photo list goes through it (`holdPhotoLock`), so none is written in between.
 *
 * Medusa's locking module (Redis), not a Postgres lock: that one keeps a database connection while
 * `job` needs others of the same pool. Redis away: no lock, and the change is refused.
 *
 * Always the last lock, after those of the files (`withNewPhotos`): a save of photos and prices has
 * the variants' price lock first (`productMarginGuard`), and nothing in here takes another one. So
 * two saves never wait for each other.
 */
export const withPhotoLock = <T>(
  container: MedusaContainer,
  productIds: string[],
  job: () => Promise<T>,
): Promise<T> =>
  withLocks(
    container,
    productIds.map((id) => `product-photos:${id}`),
    job,
    () => new PhotoError(PHOTOS_BUSY_MESSAGE),
  );

/** Runs `job` while none of these library files (`usageKey`) is deleted or newly used. */
export const withFileLock = <T>(
  container: MedusaContainer,
  keys: string[],
  job: () => Promise<T>,
  message = PHOTO_FILE_BUSY_MESSAGE,
): Promise<T> =>
  withLocks(
    container,
    keys.map((key) => `media-file:${key}`),
    job,
    () => new PhotoError(message, "photo_file_busy"),
  );

/**
 * The library uploads among `urls`, by `usageKey`, that the product does not have yet. Only these
 * can be deleted from under a save: a photo in use is not deleted, and of a photo from another
 * address the library deletes only its own row, never the file.
 */
export function newUploads(urls: string[], has: string[] = []): Map<string, string> {
  const had = new Set(has.map(usageKey));
  return new Map(
    urls
      .map((url) => [usageKey(url), url] as const)
      .filter(([key]) => isGeneratedName(key) && !had.has(key)),
  );
}

type Rows = { url: string; id?: string }[];
const query = async (container: MedusaContainer, sql: string, bindings: readonly unknown[]) =>
  (
    await (
      container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
        raw: (sql: string, bindings: readonly unknown[]) => Promise<{ rows: Rows }>;
      }
    ).raw(sql, bindings)
  ).rows;

/**
 * Which of these uploads were deleted from the library. Each has a row there, so a name without a
 * row is a deleted file. Call it under the file lock.
 */
export async function deletedFiles(
  container: MedusaContainer,
  uploads: Map<string, string>,
): Promise<Set<string>> {
  const gone = new Set(uploads.keys());
  if (!gone.size) return gone;
  const exact = `select url from media_item where deleted_at is null and url = any(?)`;
  for (const { url } of await query(container, exact, [[...uploads.values()]])) {
    gone.delete(usageKey(url));
  }
  if (!gone.size) return gone;
  // Written in another way than the library has it.
  const key = usageKeySql("url");
  const same = `select ${key} as url from media_item where deleted_at is null and ${key} = any(?)`;
  for (const { url } of await query(container, same, [[...gone]])) gone.delete(url);
  return gone;
}

/**
 * Runs `job`, which gives these products these photos (without `id`: a new product), under the lock
 * of each new library file, then the photo lock of each product (issue 2489). Refused when one of
 * the files was deleted. A product that has a deleted photo already can still be saved.
 */
export async function withNewPhotos<T>(
  container: MedusaContainer,
  products: { id?: string; urls: string[] }[],
  job: () => Promise<T>,
): Promise<T> {
  const ids = products.flatMap((p) => p.id ?? []);
  const uploads = products.some((p) => newUploads(p.urls).size);
  const files = async () => {
    const has = new Map<string, string[]>();
    if (uploads && ids.length) {
      const photos = `select product_id as id, url from image
          where product_id = any(?) and deleted_at is null
        union all select id, thumbnail from product where id = any(?) and thumbnail is not null`;
      for (const { id, url } of await query(container, photos, [ids, ids])) {
        has.set(id!, [...(has.get(id!) ?? []), url]);
      }
    }
    return new Map(products.flatMap((p) => [...newUploads(p.urls, has.get(p.id ?? ""))]));
  };
  const before = await files();
  return withFileLock(container, [...before.keys()], () =>
    withPhotoLock(container, ids, async () => {
      const now = uploads ? await files() : before;
      // Somebody took one off the product just now: its file is not locked.
      if ([...now.keys()].some((key) => !before.has(key))) {
        throw new PhotoError(PHOTOS_BUSY_MESSAGE);
      }
      if ((await deletedFiles(container, now)).size)
        throw new PhotoError(PHOTO_DELETED_MESSAGE, "photo_deleted");
      return job();
    }),
  );
}

/**
 * A product's next `updated_at`: now, and always later than the one it has, also when both are in
 * the same millisecond (the precision the API shows). For `update product set updated_at = ...`.
 */
export const nextUpdatedAt = (current: string) =>
  `greatest(date_trunc('milliseconds', clock_timestamp()),
            date_trunc('milliseconds', ${current}) + interval '1 millisecond')`;

type Moved = { id: string; before: string; moved: string };
type Pg = { raw: (sql: string, bindings: readonly unknown[]) => Promise<{ rows: Moved[] }> };
const pgOf = (container: MedusaContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/**
 * Moves these products' `updated_at` on: Medusa leaves it alone when only photos change, and a save
 * made from the photos before would then pass `checkProductStaleWrite` and remove the new one.
 *
 * Once under the photo lock before the write, and once more right after it, in Medusa's step
 * (workflows/hooks/slug-redirects.ts): who read the product between the first and the write has the
 * old photos, and must not have the version that the product ends up with.
 *
 * Answers with what `putBack` needs when the write failed.
 */
export async function photosChange(
  container: MedusaContainer,
  productIds: string[],
): Promise<Moved[]> {
  const { rows } = await pgOf(container).raw(
    `with old as (
       select id, updated_at from product where id = any(?) and deleted_at is null
        order by id for update)
     update product p set updated_at = ${nextUpdatedAt("old.updated_at")}
       from old where p.id = old.id
     returning p.id, CAST(old.updated_at AS text) as before, CAST(p.updated_at AS text) as moved`,
    [productIds],
  );
  return rows;
}

/**
 * Undoes `photosChange` after a write that failed, so nobody is told of a change that was not made.
 * Only while the product still has that `updated_at`: a later change stays as it is. So does a
 * failed save that also changed the name or the thumbnail, as Medusa moved `updated_at` itself:
 * a colleague is then told of a change that is not there, and loads the page again (accepted).
 *
 * It stays too once photos were written: `updated_at` moved on again then, and a batch that fails
 * keeps the photos it wrote (Medusa, issue 2489).
 */
export async function putBack(container: MedusaContainer, rows: Moved[]): Promise<void> {
  for (const { id, before, moved } of rows) {
    await pgOf(container).raw(
      `update product set updated_at = CAST(? AS timestamptz)
        where id = ? and updated_at = CAST(? AS timestamptz)`,
      [before, id, moved],
    );
  }
}

type SentProduct = { id?: unknown; images?: unknown; thumbnail?: unknown };
const sendsPhotos = (product: SentProduct) => "images" in product || "thumbnail" in product;

/** The addresses of the photos in a product of a request or a file. */
export const photoUrls = ({ images, thumbnail }: SentProduct): string[] =>
  [...(Array.isArray(images) ? images.map((i) => (i as { url?: unknown })?.url) : []), thumbnail]
    .filter((url) => typeof url === "string")
    .filter(Boolean);

/** The products that one of Medusa's three product routes saves with photos, and the photos. */
function savedPhotosOf(req: MedusaRequest): { id?: string; urls: string[] }[] {
  const body = (req.validatedBody ?? req.body ?? {}) as SentProduct & Record<string, unknown>;
  const list = (value: unknown): SentProduct[] =>
    (Array.isArray(value) ? value : []).filter((p) => p && typeof p === "object");
  const { id } = req.params;
  const updates = id ? [{ ...body, id }] : list(body.update);
  return [
    ...updates.filter(sendsPhotos).map((p) => ({ id: String(p.id), urls: photoUrls(p) })),
    ...(id ? [] : [body, ...list(body.create)])
      .map((p) => ({ urls: photoUrls(p) }))
      .filter((p) => p.urls.length),
  ];
}

/**
 * Medusa's product saves that send photos hold the lock until they have answered. Goes before
 * `checkProductStaleWrite`: a save that waited here is then checked against the product as it is.
 * A save without a version is not checked, and moves `updated_at` on here; back when it fails.
 */
export async function holdPhotoLock(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const products = savedPhotosOf(req);
  if (!products.length) return next();
  const ids = products.flatMap((p) => p.id ?? []);
  let entered = false;
  const { additional_data } = (req.validatedBody ?? {}) as {
    additional_data?: { expected_updated_at?: unknown } | null;
  };
  await withNewPhotos(req.scope, products, async () => {
    const moved = additional_data?.expected_updated_at ? [] : await photosChange(req.scope, ids);
    entered = true;
    await untilAnswered(res, next);
    if (res.statusCode >= 400) await putBack(req.scope, moved);
  }).catch((err: unknown) => {
    if (!entered) next(err);
  });
}
