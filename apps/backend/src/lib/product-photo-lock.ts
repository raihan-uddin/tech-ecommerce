import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { isGeneratedName, usageKey, usageKeySql } from "./media-places";
import { FILE_BUSY_MESSAGE, PHOTO_DELETED_MESSAGE, PHOTOS_BUSY_MESSAGE } from "./price-margin-text";
import { withLocks } from "./stock-lock";
import { untilAnswered } from "./stock-lock-middleware";

/** Nothing was written (409, as StockBusyError): the lock is taken, or a photo is gone. */
class PhotoError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
}

/**
 * Runs `job` while holding these products' photo lock (issue 2480). Medusa stores a product's photos as one
 * list, so a job that adds to them reads the list and writes it back whole: do both in here. Every
 * save of a photo list goes through it (`holdPhotoLock`), so none is written in between.
 *
 * Medusa's locking module (Redis), not a Postgres lock: that one keeps a database connection while
 * `job` needs others of the same pool. Redis away: no lock, and the change is refused.
 *
 * `urls`: the photos that are written. Their files are locked too (issue 2489), so the library does
 * not delete one in between (`withFileLock`).
 *
 * Always the last locks, the files before the products: a save of photos and prices has the variants' price lock first
 * (`productMarginGuard`), and nothing in here takes another one. So two saves never wait for each
 * other.
 */
export const withPhotoLock = <T>(
  container: MedusaContainer,
  productIds: string[],
  job: () => Promise<T>,
  urls: string[] = [],
): Promise<T> =>
  withLocks(
    container,
    // `withLocks` takes them sorted: "media-file" is before "product-photos".
    [...urls.map(fileKey), ...productIds.map((id) => `product-photos:${id}`)],
    job,
    () => new PhotoError(PHOTOS_BUSY_MESSAGE),
  );

const fileKey = (url: string) => `media-file:${usageKey(url)}`;

/** Runs `job`, which deletes this file, while no product is saved with it. Takes no other lock. */
export const withFileLock = <T>(
  container: MedusaContainer,
  url: string,
  job: () => Promise<T>,
): Promise<T> => withLocks(container, [fileKey(url)], job, () => new PhotoError(FILE_BUSY_MESSAGE));

/**
 * Whether one of these photos was deleted from the library. Every upload to it has a generated name
 * and a row, so a name without a row is a deleted file. Not for a photo that one of these products
 * has already: its page must stay possible to save. Call it under the lock.
 */
export async function hasDeletedPhoto(
  container: MedusaContainer,
  productIds: string[],
  urls: string[],
): Promise<boolean> {
  const uploads = [...new Set(urls)].filter((url) => isGeneratedName(usageKey(url)));
  if (!uploads.length) return false;
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    raw: (sql: string, bindings: readonly unknown[]) => Promise<{ rows: { url: string }[] }>;
  };
  const { rows } = await pg.raw(
    `select url from media_item where url = any(?) and deleted_at is null
     union select url from image where product_id = any(?) and deleted_at is null
     union select thumbnail from product where id = any(?) and thumbnail is not null`,
    [uploads, productIds, productIds],
  );
  const known = new Set(rows.map((r) => usageKey(r.url)));
  const left = [...new Set(uploads.map(usageKey))].filter((key) => !known.has(key));
  if (!left.length) return false;
  // Written in another way than the library has it.
  const { rows: same } = await pg.raw(
    `select distinct ${usageKeySql("url")} as url from media_item
      where deleted_at is null and ${usageKeySql("url")} = any(?)`,
    [left],
  );
  return same.length < left.length;
}

/**
 * A product's next `updated_at`: now, and always later than the one it has, also when both are in
 * the same millisecond (the precision the API shows). For `update product set updated_at = ...`.
 */
export const nextUpdatedAt = (current: string) =>
  `greatest(date_trunc('milliseconds', clock_timestamp()),
            date_trunc('milliseconds', ${current}) + interval '1 millisecond')`;

type Moved = { id: string; before: string; moved: string; photos: string };
/** The photos of product `p`, to compare. */
const PHOTOS = `concat(p.thumbnail, chr(10), (
  select string_agg(i.url, chr(10) order by i.rank, i.url) from image i
   where i.product_id = p.id and i.deleted_at is null))`;
type Pg = { raw: (sql: string, bindings: readonly unknown[]) => Promise<{ rows: Moved[] }> };
const pgOf = (container: MedusaContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/**
 * Moves these products' `updated_at` on: Medusa leaves it alone when only photos change, and a save
 * made from the photos before would then pass `checkProductStaleWrite` and remove the new one.
 *
 * Once under the photo lock before the write, and once more after it, in the `productsUpdated` hook
 * (workflows/hooks/product-brand.ts): who read the product between the first and the write has the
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
     returning p.id, CAST(old.updated_at AS text) as before, CAST(p.updated_at AS text) as moved,
               ${PHOTOS} as photos`,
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
 * A batch that fails keeps the photos it wrote (Medusa). Then `updated_at` moves on once more
 * instead (issue 2489), for who read the old photos after the first move.
 */
export async function putBack(container: MedusaContainer, rows: Moved[]): Promise<void> {
  for (const { id, before, moved, photos } of rows) {
    await pgOf(container).raw(
      `update product p set updated_at =
         case when ${PHOTOS} = ? then CAST(? AS timestamptz) else ${nextUpdatedAt("p.updated_at")} end
        where p.id = ? and p.updated_at = CAST(? AS timestamptz)`,
      [photos, before, id, moved],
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

/** What one of Medusa's three product routes saves: the products whose photos it replaces, and the photos. */
function savedPhotosOf(req: MedusaRequest): { ids: string[]; urls: string[] } {
  const body = (req.validatedBody ?? req.body ?? {}) as SentProduct & Record<string, unknown>;
  const list = (value: unknown): SentProduct[] =>
    (Array.isArray(value) ? value : []).filter((p) => p && typeof p === "object");
  const updates = req.params.id ? [{ ...body, id: req.params.id }] : list(body.update);
  const changed = updates.filter(sendsPhotos);
  return {
    ids: changed.map((p) => String(p.id)),
    urls: [...changed, ...(req.params.id ? [] : [body, ...list(body.create)])].flatMap(photoUrls),
  };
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
  const { ids, urls } = savedPhotosOf(req);
  if (!ids.length && !urls.length) return next();
  let entered = false;
  const { additional_data } = (req.validatedBody ?? {}) as {
    additional_data?: { expected_updated_at?: unknown } | null;
  };
  await withPhotoLock(
    req.scope,
    ids,
    async () => {
      if (await hasDeletedPhoto(req.scope, ids, urls)) throw new PhotoError(PHOTO_DELETED_MESSAGE);
      const moved = additional_data?.expected_updated_at ? [] : await photosChange(req.scope, ids);
      entered = true;
      await untilAnswered(res, next);
      if (res.statusCode >= 400) await putBack(req.scope, moved);
    },
    urls,
  ).catch((err: unknown) => {
    if (!entered) next(err);
  });
}
