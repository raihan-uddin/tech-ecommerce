import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { withLocks } from "./stock-lock";
import { untilAnswered } from "./stock-lock-middleware";

/** Shown to staff (বাংলা in src/admin/lib/sdk.ts). */
export const PHOTOS_BUSY_MESSAGE =
  "Another change of this product's photos is still running. Try again in a moment.";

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

type Pg = { raw: (sql: string, bindings: readonly unknown[]) => Promise<unknown> };

/**
 * Moves these products' `updated_at` on: Medusa leaves it alone when only photos change, and a save
 * made from the photos before would then pass `checkProductStaleWrite` and remove the new one.
 * Call it under the photo lock, before the write.
 */
export const photosChange = (container: MedusaContainer, productIds: string[]): Promise<unknown> =>
  (container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg).raw(
    `update product set updated_at = date_trunc('milliseconds', clock_timestamp())
      where id = any(?) and deleted_at is null`,
    [productIds],
  );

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
 * A save without a version is not checked, and moves `updated_at` on here.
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
    if (!additional_data?.expected_updated_at) await photosChange(req.scope, ids);
    entered = true;
    return untilAnswered(res, next);
  }).catch((err: unknown) => {
    if (!entered) next(err);
  });
}
