import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { plainText, STAFF_TEXT_MAX } from "../../../../lib/reviews";
import { revalidateProducts } from "../../../../lib/storefront-revalidate";
import {
  answerQuestionWorkflow,
  deleteQuestionWorkflow,
} from "../../../../workflows/reviews/moderate";
import {
  answerChanged,
  expectedVersion,
  expectedVersionOf,
  ownAnswerName,
  publicAnswerer,
  requireAnswerName,
  staffAuthor,
} from "../../reviews/helpers";
import { QUESTION_FIELDS } from "../route";

export const AnswerQuestionBody = z
  .object({
    status: z.enum(["published", "rejected", "hidden"]).optional(),
    answer: plainText(1, STAFF_TEXT_MAX).nullable().optional(),
    // Issue 327: the name shown with the answer (the shop, or the staff member who is signed in)
    // and whether the question is in the product FAQ.
    answer_as: z.enum(["shop", "staff"]).optional(),
    show_in_faq: z.boolean().optional(),
    expected_version: expectedVersion,
  })
  .strict()
  .refine((b) => Object.entries(b).some(([k, v]) => k !== "expected_version" && v !== undefined), {
    message: "Send status, answer, answer_as and/or show_in_faq",
  })
  // A name goes on an answer only with the text its owner sends: nobody signs a colleague's answer.
  .refine((b) => b.answer_as !== "staff" || typeof b.answer === "string", {
    message: "answer_as staff: send the answer with it",
  });

/**
 * POST /admin/questions/:id {status?, answer?} (`reviews.moderate`, issue 903): answer a question
 * and publish it, or reject it. Publishing needs an answer (400 without one). `hidden` (issue 326)
 * takes it off the page and keeps it; `published` shows it again. `answer_as` (issue 327) sets the
 * name shown with the answer: `shop`, or `staff` for the signed-in staff member's display name (400
 * when the profile's name is missing, an email address or a user id, issue 1736).
 * `staff` is taken only together with `answer` (400 alone), and a new answer text sent without
 * `answer_as` goes out under the shop's name: a name is never left on text its owner did not send.
 * `show_in_faq` puts a published question in the product FAQ block and its FAQ schema (400 for any
 * other status; a question that leaves the page leaves the FAQ). The customer's text
 * is never changed. Audited (`question.answer`); the product page is refreshed.
 * With `expected_version` (the `updated_at` the caller read) and a question changed since: 409
 * `review_changed`, nothing written (issue 427).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof AnswerQuestionBody>>,
  res: MedusaResponse,
) {
  const { answer_as, ...change } = req.validatedBody;
  const done = await answerQuestionWorkflow(req.scope)
    .run({
      input: {
        id: req.params.id!,
        ...change,
        ...(answer_as
          ? {
              answered_by:
                answer_as === "staff" ? requireAnswerName(await ownAnswerName(req)) : null,
            }
          : {}),
        actor: auditActor(req),
      },
    })
    .catch((err: unknown) => answerChanged(res, err));
  if (!done) return;
  const { result } = done;
  const q = result as unknown as Record<string, unknown>;
  await revalidateProducts(req.scope, [q.product_id as string]);
  res.json({
    question: staffAuthor(
      req,
      publicAnswerer(Object.fromEntries(QUESTION_FIELDS.map((f) => [f, q[f] ?? null]))),
    ),
  });
}

/**
 * DELETE /admin/questions/:id (`reviews.moderate` + `content.publish`, issue 326): removes the
 * question for good. No screen brings it back. Audited (`question.delete`). `?expected_version=`
 * as the POST's (issue 427).
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const expected_version = expectedVersionOf(req);
  const done = await deleteQuestionWorkflow(req.scope)
    .run({
      input: { id, actor: auditActor(req), ...(expected_version ? { expected_version } : {}) },
    })
    .catch((err: unknown) => answerChanged(res, err));
  if (!done) return;
  const { result } = done;
  await revalidateProducts(req.scope, [result.product_id]);
  res.json({ id, deleted: true });
}
