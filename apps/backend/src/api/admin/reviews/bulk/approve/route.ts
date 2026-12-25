import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { revalidateProducts } from "../../../../../lib/storefront-revalidate";
import { moderateReviewWorkflow } from "../../../../../workflows/reviews/moderate";

/** Reviews approved in one request. */
export const BULK_APPROVE_MAX = 10;

export const BulkApproveReviewsBody = z
  .object({
    ids: z
      .array(z.string().min(1).max(64))
      .min(1)
      .max(BULK_APPROVE_MAX)
      .refine((ids) => new Set(ids).size === ids.length, { message: "Each id once" }),
  })
  .strict();

type Result = { id: string; ok: true } | { id: string; ok: false; message: string };

/**
 * POST /admin/reviews/bulk/approve {ids} (`reviews.moderate`, issue 326): approves up to 10
 * reviews. Each one runs the single-review workflow, so each gets its own audit entry
 * (`review.moderate`) and one that fails (an unknown id, an audit entry that cannot be written)
 * does not stop the others. Always 200 for a valid body: `results` says what happened per id.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof BulkApproveReviewsBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  const results: Result[] = [];
  const productIds = new Set<string>();
  for (const id of req.validatedBody.ids) {
    try {
      const { result } = await moderateReviewWorkflow(req.scope).run({
        input: { id, status: "approved", actor },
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
      results.push({ id, ok: false, message: known || "Not approved" });
    }
  }
  await revalidateProducts(req.scope, [...productIds]);
  res.json({ results, approved: results.filter((r) => r.ok).length });
}
