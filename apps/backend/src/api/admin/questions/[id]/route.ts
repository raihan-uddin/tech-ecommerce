import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { plainText, STAFF_TEXT_MAX } from "../../../../lib/reviews";
import { revalidateProducts } from "../../../../lib/storefront-revalidate";
import {
  answerQuestionWorkflow,
  deleteQuestionWorkflow,
} from "../../../../workflows/reviews/moderate";
import { QUESTION_FIELDS } from "../route";

export const AnswerQuestionBody = z
  .object({
    status: z.enum(["published", "rejected", "hidden"]).optional(),
    answer: plainText(1, STAFF_TEXT_MAX).nullable().optional(),
  })
  .strict()
  .refine((b) => b.status !== undefined || b.answer !== undefined, {
    message: "Send status and/or answer",
  });

/**
 * POST /admin/questions/:id {status?, answer?} (`reviews.moderate`, issue 903): answer a question
 * and publish it, or reject it. Publishing needs an answer (400 without one). `hidden` (issue 326)
 * takes it off the page and keeps it; `published` shows it again. The customer's text
 * is never changed. Audited (`question.answer`); the product page is refreshed.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof AnswerQuestionBody>>,
  res: MedusaResponse,
) {
  const { result } = await answerQuestionWorkflow(req.scope).run({
    input: { id: req.params.id!, ...req.validatedBody, actor: auditActor(req) },
  });
  const q = result as unknown as Record<string, unknown>;
  await revalidateProducts(req.scope, [q.product_id as string]);
  res.json({ question: Object.fromEntries(QUESTION_FIELDS.map((f) => [f, q[f] ?? null])) });
}

/**
 * DELETE /admin/questions/:id (`reviews.moderate` + `content.publish`, issue 326): removes the
 * question for good. No screen brings it back. Audited (`question.delete`).
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const { result } = await deleteQuestionWorkflow(req.scope).run({
    input: { id, actor: auditActor(req) },
  });
  await revalidateProducts(req.scope, [result.product_id]);
  res.json({ id, deleted: true });
}
