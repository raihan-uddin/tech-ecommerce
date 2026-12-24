import type {
  AuthenticatedMedusaRequest,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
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
    // Issue 327: the name shown with the answer (the shop, or the staff member who is signed in)
    // and whether the question is in the product FAQ.
    answer_as: z.enum(["shop", "staff"]).optional(),
    show_in_faq: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: "Send status, answer, answer_as and/or show_in_faq",
  })
  // A name goes on an answer only with the text its owner sends: nobody signs a colleague's answer.
  .refine((b) => b.answer_as !== "staff" || typeof b.answer === "string", {
    message: "answer_as staff: send the answer with it",
  });

const STAFF_NAME_MAX = 80;

/**
 * The signed-in staff member's display name, from their profile: first and last name, never the
 * email or the id. 400 when the profile has no name, so nothing else can stand in for it.
 */
async function staffDisplayName(req: MedusaRequest) {
  const id = (req as AuthenticatedMedusaRequest).auth_context?.actor_id;
  const [user] = id
    ? await req.scope
        .resolve(Modules.USER)
        .listUsers({ id }, { select: ["first_name", "last_name"], take: 1 })
    : [];
  // Cleaned as any public text is (no control characters), since the product page prints it.
  const name = plainText(1, STAFF_NAME_MAX).safeParse(
    [user?.first_name, user?.last_name].filter(Boolean).join(" ").replace(/\s+/g, " "),
  );
  if (!name.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Add your name (up to 80 characters) in your profile first: the product page shows it with the answer.",
    );
  }
  return name.data;
}

/**
 * POST /admin/questions/:id {status?, answer?} (`reviews.moderate`, issue 903): answer a question
 * and publish it, or reject it. Publishing needs an answer (400 without one). `hidden` (issue 326)
 * takes it off the page and keeps it; `published` shows it again. `answer_as` (issue 327) sets the
 * name shown with the answer: `shop`, or `staff` for the signed-in staff member's display name.
 * `staff` is taken only together with `answer` (400 alone), and a new answer text sent without
 * `answer_as` goes out under the shop's name: a name is never left on text its owner did not send.
 * `show_in_faq` puts a published question in the product FAQ block and its FAQ schema (400 for any
 * other status; a question that leaves the page leaves the FAQ). The customer's text
 * is never changed. Audited (`question.answer`); the product page is refreshed.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof AnswerQuestionBody>>,
  res: MedusaResponse,
) {
  const { answer_as, ...change } = req.validatedBody;
  const { result } = await answerQuestionWorkflow(req.scope).run({
    input: {
      id: req.params.id!,
      ...change,
      ...(answer_as
        ? { answered_by: answer_as === "staff" ? await staffDisplayName(req) : null }
        : {}),
      actor: auditActor(req),
    },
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
