import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { withLocks } from "./stock-lock";

type Row = { updated_at: string; at: Date; fields: string };
type Pg = {
  raw: (sql: string, bindings?: readonly unknown[]) => Promise<{ rows: Row[] }>;
};

/** The brand's `updated_at` as the caller read it (`GET /admin/brands/:id`). */
export const ExpectedUpdatedAt = z.string().datetime({ offset: true }).optional();

export const BRAND_CHANGED_MESSAGE =
  "This brand changed while you were editing. Load it again, check and save again.";
export const BRAND_BUSY_MESSAGE =
  "Another save of this brand is still running. Try again in a moment.";

/** The lock could not be taken in time: nothing was written (409, as StockBusyError). */
class BrandBusyError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
}

/** All of a brand but its `updated_at`. A text cleared or undone may stay as a null key: no text. */
const FIELDS = `jsonb_strip_nulls(to_jsonb(brand) - 'updated_at'
  || jsonb_build_object('content', coalesce(content, '{}'::jsonb)))::text`;

/**
 * The two writes of a brand (issue 394), one at a time per brand: the page text is read, merged
 * and written whole, so two at once would lose one change. That holds for the two admin routes
 * only: `scripts/import-page-content.ts` writes the page text without this lock. With `expected`,
 * `write` runs only while the brand is still the one the caller read (as
 * lib/product-stale-write.ts); else nothing is written, the answer is 409 `brand_changed` and
 * this returns null. Without it (the Medusa admin's brand page) the write goes ahead, after the
 * one before it.
 *
 * A write that fails and is undone gets its old `updated_at` back, so the same save can be sent
 * again.
 */
export async function writeBrand<T>(
  req: MedusaRequest,
  res: MedusaResponse,
  expected: string | undefined,
  write: () => Promise<T>,
): Promise<T | null> {
  const id = req.params.id!;
  const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const locked = async () => {
    const { rows } = await pg.raw(
      `select updated_at::text as updated_at, updated_at as at, ${FIELDS} as fields
       from brand where id = ? and deleted_at is null`,
      [id],
    );
    const before = rows[0];
    // No such brand: the write answers 404.
    if (!before) return write();
    const now = new Date(before.at);
    if (expected !== undefined && now.getTime() !== new Date(expected).getTime()) {
      res.status(409).json({
        type: "conflict",
        code: "brand_changed",
        message: BRAND_CHANGED_MESSAGE,
        updated_at: now.toISOString(),
      });
      return null;
    }
    try {
      return await write();
    } catch (err) {
      await pg
        .raw(
          `update brand set updated_at = CAST(? AS timestamptz) where id = ? and ${FIELDS} = ?`,
          [before.updated_at, id, before.fields],
        )
        .catch(() => undefined);
      throw err;
    }
  };
  return withLocks(
    req.scope,
    [`brand:${id}`],
    locked,
    () => new BrandBusyError(BRAND_BUSY_MESSAGE),
  );
}
