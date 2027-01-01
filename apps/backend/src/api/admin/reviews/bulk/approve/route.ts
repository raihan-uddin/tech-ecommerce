import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { revalidateProducts } from "../../../../../lib/storefront-revalidate";
import { isReviewChanged, moderateReviewWorkflow } from "../../../../../workflows/reviews/moderate";

/** Reviews approved in one request. */
export const BULK_APPROVE_MAX = 10;

export const BulkApproveReviewsBody = z
  .object({
    ids: z
      .array(z.string().min(1).max(64))
      .min(1)
      .max(BULK_APPROVE_MAX)
      .refine((ids) => new Set(ids).size === ids.length, { message: "Each id once" }),
    // Issue 427: the `updated_at` of each review as the staff member read it, by id.
    expected_versions: z.record(z.string().max(64), z.string().min(1).max(40)).optional(),
  })
  .strict();

type Result =
  { id: string; ok: true } | { id: string; ok: false; message: string; code?: "review_changed" };

/**
 * POST /admin/reviews/bulk/approve {ids} (`reviews.moderate`, issue 326): approves up to 10
 * reviews. Each one runs the single-review workflow, so each gets its own audit entry
 * (`review.moderate`) and one that fails (an unknown id, an audit entry that cannot be written)
 * does not stop the others. A review changed since the version in `expected_versions` is not
 * approved (`code: review_changed`). Always 200 for a valid body: `results` says what happened
 * per id.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof BulkApproveReviewsBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  const results: Result[] = [];
  const productIds = new Set<string>();
  const { ids, expected_versions } = req.validatedBody;
  for (const id of ids) {
    try {
      const { result } = await moderateReviewWorkflow(req.scope).run({
        input: {
          id,
          status: "approved",
          actor,
          ...(expected_versions?.[id] ? { expected_version: expected_versions[id] } : {}),
        },
      });
      productIds.add((result as unknown as { product_id: string }).product_id);
      results.push({ id, ok: true });
    } catch (e) {
      // Our own refusals say why; anything else (a database or code error) gets a fixed text, so
      // no internal detail reaches the screen. The server log has the error.
      const known = MedusaError.isMedusaError(e) && e.message;
      if (!known)
        req.scope
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error(`bulk approve review ${id}: ${String(e)}`);
      results.push({
        id,
        ok: false,
        message: known || "Not approved",
        ...(isReviewChanged(e) ? { code: "review_changed" } : {}),
      });
    }
  }
  await revalidateProducts(req.scope, [...productIds]);
  res.json({ results, approved: results.filter((r) => r.ok).length });
}
