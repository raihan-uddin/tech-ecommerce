import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { BRAND_MODULE } from "../modules/brand";
import type BrandModuleService from "../modules/brand/service";
import { PRODUCT_CHANGED_MESSAGE } from "./price-margin-text";
import { nextUpdatedAt } from "./product-photo-lock";

type Pg = { raw: (sql: string, bindings?: readonly unknown[]) => Promise<{ rows: Row[] }> };
type Row = { updated_at: Date };

/**
 * Stale-write check for `POST /admin/products/:id` (issue 2325). The caller sends the product's
 * `updated_at` it last saw as `additional_data.expected_updated_at`; when the product has moved
 * on, nothing is written and the answer is 409 with the `updated_at` there is now. Without it the
 * route writes as before. Medusa's own admin sends it with photos only (issue 2482, our patch of it).
 *
 * Check and claim are one statement: `updated_at` is moved on only while it is still the expected
 * value, so of two saves sent with the same value exactly one gets through, however close
 * together. Medusa's write then runs in its own transaction; a write without the precondition
 * that lands between the claim and that write is still overwritten (last write wins, as today).
 * A save of photos moves `updated_at` on once more after the write (`photosChange`): a read in
 * between shows the old photos, and the claim is not the version to save them with.
 * If the write then fails (an answer of 400 or more), or the connection closes before an answer
 * is sent (the caller gave up: whether the write went through is then unknown), the claimed
 * `updated_at` is put back once, so a retry is not refused. Putting it back only applies while
 * the product still carries the claim: a write that did go through has moved it on since.
 * A write that fails after Medusa wrote the product cannot be given back (its compensation moves
 * `updated_at` again), so what is known to fail is refused before the claim: an unknown brand
 * (`checkProductBrand`, issue 2336). Compared to the millisecond, the precision the API shows.
 */
export async function checkProductStaleWrite(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.validatedBody as
    { additional_data?: Record<string, unknown> | null } | undefined;
  const expected = body?.additional_data?.expected_updated_at;
  if (typeof expected !== "string") return next();
  const id = req.params.id;
  try {
    const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
    const { rows: claimed } = await pg.raw(
      `update product set updated_at = ${nextUpdatedAt("updated_at")}
       where id = ? and deleted_at is null
         and date_trunc('milliseconds', updated_at) = CAST(? AS timestamptz)
       returning updated_at`,
      [id, expected],
    );
    if (claimed.length) {
      const claim = claimed[0]!.updated_at;
      let settled = false;
      const giveBack = () => {
        if (settled) return;
        settled = true;
        pg.raw(
          `update product set updated_at = CAST(? AS timestamptz) where id = ? and updated_at = ?`,
          [expected, id, claim],
        ).catch(() => undefined);
      };
      // `finish`: the answer was sent. `close` also comes after it, so only a close without an
      // answer counts (issue 2336).
      res.on("finish", () => {
        if (res.statusCode >= 400) giveBack();
        else settled = true;
      });
      res.on("close", () => {
        if (!res.writableFinished) giveBack();
      });
      return next();
    }
    const { rows: now } = await pg.raw(
      `select updated_at from product where id = ? and deleted_at is null`,
      [id],
    );
    // No product: Medusa answers 404.
    if (!now.length) return next();
    res.status(409).json({
      type: "conflict",
      code: "product_changed",
      message: PRODUCT_CHANGED_MESSAGE,
      updated_at: new Date(now[0]!.updated_at).toISOString(),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * `POST /admin/products/:id` with `additional_data.brand_id`: an unknown brand is a 400 before
 * anything is written (issue 2336). The product-brand hook checks it too, but only after Medusa
 * wrote the product, when the stale-write claim can no longer be given back. Runs before
 * `checkProductStaleWrite`.
 */
export async function checkProductBrand(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.validatedBody as
    { additional_data?: Record<string, unknown> | null } | undefined;
  const brandId = body?.additional_data?.brand_id;
  // null removes the brand; anything else that is not an id is left to the hook's own check.
  if (typeof brandId !== "string" || !brandId) return next();
  try {
    const [brand] = await req.scope
      .resolve<BrandModuleService>(BRAND_MODULE)
      .listBrands({ id: brandId }, { select: ["id"] });
    if (!brand) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Unknown brand_id");
    next();
  } catch (err) {
    next(err);
  }
}
