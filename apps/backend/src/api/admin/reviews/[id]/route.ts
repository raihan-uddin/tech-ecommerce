import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { plainText, STAFF_TEXT_MAX } from "../../../../lib/reviews";
import { revalidateProducts } from "../../../../lib/storefront-revalidate";
import {
  deleteReviewWorkflow,
  moderateReviewWorkflow,
} from "../../../../workflows/reviews/moderate";
import { answerChanged, expectedVersion, expectedVersionOf, staffAuthor } from "../helpers";
import { REVIEW_FIELDS } from "../route";

export const ModerateReviewBody = z
  .object({
    status: z.enum(["approved", "rejected", "hidden"]).optional(),
    reply: plainText(1, STAFF_TEXT_MAX).nullable().optional(), // null removes the reply
    expected_version: expectedVersion,
  })
  .strict()
  .refine((b) => b.status !== undefined || b.reply !== undefined, {
    message: "Send status and/or reply",
  });

/**
 * POST /admin/reviews/:id {status?, reply?} (`reviews.moderate`, issue 903): approve or reject a
 * review and write the shop's public reply. `hidden` (issue 326) takes it off the page and keeps
 * it; `approved` shows it again. The customer's text is never changed. Audited
 * (`review.moderate`); the product page is refreshed. With `expected_version` (the `updated_at`
 * the caller read) and a review changed since: 409 `review_changed`, nothing written (issue 427).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ModerateReviewBody>>,
  res: MedusaResponse,
) {
  const done = await moderateReviewWorkflow(req.scope)
    .run({ input: { id: req.params.id!, ...req.validatedBody, actor: auditActor(req) } })
    .catch((err: unknown) => answerChanged(res, err));
  if (!done) return;
  const { result } = done;
  const r = result as unknown as Record<string, unknown>;
  await revalidateProducts(req.scope, [r.product_id as string]);
  res.json({
    review: staffAuthor(req, Object.fromEntries(REVIEW_FIELDS.map((f) => [f, r[f] ?? null]))),
  });
}

/**
 * DELETE /admin/reviews/:id (`reviews.moderate` + `content.publish`, issue 326): removes the
 * review for good. No screen brings it back. Audited (`review.delete`). `?expected_version=` as the
 * POST's (issue 427).
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const expected_version = expectedVersionOf(req);
  const done = await deleteReviewWorkflow(req.scope)
    .run({
      input: { id, actor: auditActor(req), ...(expected_version ? { expected_version } : {}) },
    })
    .catch((err: unknown) => answerChanged(res, err));
  if (!done) return;
  const { result } = done;
  await revalidateProducts(req.scope, [result.product_id]);
  res.json({ id, deleted: true });
}
