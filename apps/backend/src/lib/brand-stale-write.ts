import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

type Pg = {
  raw: (sql: string, bindings?: readonly unknown[]) => Promise<{ rows: { updated_at: Date }[] }>;
};

/** The brand's `updated_at` as the caller read it (`GET /admin/brands/:id`). */
export const ExpectedUpdatedAt = z.string().datetime({ offset: true }).optional();

export const BRAND_CHANGED_MESSAGE =
  "This brand changed while you were editing. Load it again, check and save again.";

/**
 * Stale-write check for the two writes of a brand (issue 394), as products have it
 * (lib/product-stale-write.ts). With `expected`, `write` runs only while the brand is still the one
 * the caller read; else nothing is written, the answer is 409 `brand_changed` and this returns
 * null. Without it the write goes ahead as before (the Medusa admin's brand page).
 *
 * Check and claim are one statement, so of two saves with the same `expected` exactly one gets
 * through. A write that fails gives the claim back, so the same save can be sent again.
 */
export async function writeBrand<T>(
  req: MedusaRequest,
  res: MedusaResponse,
  expected: string | undefined,
  write: () => Promise<T>,
): Promise<T | null> {
  if (expected === undefined) return write();
  const id = req.params.id!;
  const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const { rows: claimed } = await pg.raw(
    `update brand set updated_at = date_trunc('milliseconds', clock_timestamp())
     where id = ? and deleted_at is null
       and date_trunc('milliseconds', updated_at) = CAST(? AS timestamptz)
     returning updated_at`,
    [id, expected],
  );
  if (!claimed.length) {
    const { rows: now } = await pg.raw(
      `select updated_at from brand where id = ? and deleted_at is null`,
      [id],
    );
    // No such brand: the write answers 404.
    if (!now.length) return write();
    res.status(409).json({
      type: "conflict",
      code: "brand_changed",
      message: BRAND_CHANGED_MESSAGE,
      updated_at: new Date(now[0]!.updated_at).toISOString(),
    });
    return null;
  }
  try {
    return await write();
  } catch (err) {
    await pg
      .raw(`update brand set updated_at = CAST(? AS timestamptz) where id = ? and updated_at = ?`, [
        expected,
        id,
        claimed[0]!.updated_at,
      ])
      .catch(() => undefined);
    throw err;
  }
}
