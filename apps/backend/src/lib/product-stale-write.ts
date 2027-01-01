import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

type Pg = { raw: (sql: string, bindings?: readonly unknown[]) => Promise<{ rows: Row[] }> };
type Row = { updated_at: Date };

export const PRODUCT_CHANGED_MESSAGE =
  "This product changed while you were editing. Load it again, check and save again.";

/**
 * Stale-write check for `POST /admin/products/:id` (issue 2325). The caller sends the product's
 * `updated_at` it last saw as `additional_data.expected_updated_at`; when the product has moved
 * on, nothing is written and the answer is 409 with the `updated_at` there is now. Without it the
 * route writes as before (Medusa's own admin).
 *
 * Check and claim are one statement: `updated_at` is moved on only while it is still the expected
 * value, so of two saves sent with the same value exactly one gets through, however close
 * together. Medusa's write then runs in its own transaction; a write without the precondition
 * that lands between the claim and that write is still overwritten (last write wins, as today).
 * If the write then fails, the claimed `updated_at` is put back, so a retry is not refused.
 * Compared to the millisecond, the precision the API shows.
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
      `update product set updated_at = date_trunc('milliseconds', clock_timestamp())
       where id = ? and deleted_at is null
         and date_trunc('milliseconds', updated_at) = CAST(? AS timestamptz)
       returning updated_at`,
      [id, expected],
    );
    if (claimed.length) {
      const claim = claimed[0]!.updated_at;
      res.on("finish", () => {
        if (res.statusCode < 400) return;
        pg.raw(
          `update product set updated_at = CAST(? AS timestamptz) where id = ? and updated_at = ?`,
          [expected, id, claim],
        ).catch(() => undefined);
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
