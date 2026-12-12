import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { plainText, STAFF_TEXT_MAX } from "../../../../lib/reviews";
import { revalidateProducts } from "../../../../lib/storefront-revalidate";
import { moderateReviewWorkflow } from "../../../../workflows/reviews/moderate";
import { REVIEW_FIELDS } from "../route";

export const ModerateReviewBody = z
  .object({
    status: z.enum(["approved", "rejected"]).optional(),
    reply: plainText(1, STAFF_TEXT_MAX).nullable().optional(), // null removes the reply
  })
  .strict()
  .refine((b) => b.status !== undefined || b.reply !== undefined, {
    message: "Send status and/or reply",
  });

/**
 * POST /admin/reviews/:id {status?, reply?} (`reviews.moderate`, issue 903): approve or reject a
 * review and write the shop's public reply. The customer's text is never changed. Audited
 * (`review.moderate`); the product page is refreshed.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ModerateReviewBody>>,
  res: MedusaResponse,
) {
  const { result } = await moderateReviewWorkflow(req.scope).run({
    input: { id: req.params.id!, ...req.validatedBody, actor: auditActor(req) },
  });
  const r = result as unknown as Record<string, unknown>;
  await revalidateProducts(req.scope, [r.product_id as string]);
  res.json({ review: Object.fromEntries(REVIEW_FIELDS.map((f) => [f, r[f] ?? null])) });
}
