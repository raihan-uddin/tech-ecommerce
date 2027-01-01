import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { PHOTOS_BUSY_MESSAGE } from "./price-margin-text";
import { withLocks } from "./stock-lock";
import { untilAnswered } from "./stock-lock-middleware";

/** The lock could not be taken in time: nothing was written (409, as StockBusyError). */
class PhotosBusyError extends Error {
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
 * Always the last lock: a save of photos and prices has the variants' price lock first
 * (`productMarginGuard`), and nothing in here takes another one. So two saves never wait for each
 * other.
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
    () => new PhotosBusyError(PHOTOS_BUSY_MESSAGE),
  );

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

const sendsPhotos = (product: unknown) =>
  !!product && typeof product === "object" && ("images" in product || "thumbnail" in product);

/** The products whose photos `POST /admin/products/:id` or `/admin/products/batch` replaces. */
function savedPhotosOf(req: MedusaRequest): string[] {
  const body = (req.validatedBody ?? req.body) as { update?: unknown } | undefined;
  if (req.params.id) return sendsPhotos(body) ? [req.params.id] : [];
  const updates: unknown[] = Array.isArray(body?.update) ? body.update : [];
  return updates.filter(sendsPhotos).map((p) => String((p as { id?: unknown }).id));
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
  const ids = savedPhotosOf(req);
  if (!ids.length) return next();
  let entered = false;
  const { additional_data } = (req.validatedBody ?? {}) as {
    additional_data?: { expected_updated_at?: unknown } | null;
  };
  await withPhotoLock(req.scope, ids, async () => {
    const moved = additional_data?.expected_updated_at ? [] : await photosChange(req.scope, ids);
    entered = true;
    await untilAnswered(res, next);
    if (res.statusCode >= 400) await putBack(req.scope, moved);
  }).catch((err: unknown) => {
    if (!entered) next(err);
  });
}
