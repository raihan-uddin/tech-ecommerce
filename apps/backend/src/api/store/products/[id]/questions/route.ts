import type {
  AuthenticatedMedusaRequest,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import {
  assertNotBlocked,
  assertPublishedProduct,
  customerPublicName,
  pageParams,
  questionView,
  reviewsService,
  type StoreQuestionBody,
} from "../../../../../lib/reviews";

/**
 * GET /store/products/:id/questions?limit&offset&faq: the product's **answered** questions, newest
 * answer first. Public. Holds the asker's public name only, and the name the answer was given as
 * (`answered_by`: a staff display name, or null for the shop). `faq=1` (issue 327) keeps the ones
 * staff marked "Show in product FAQ".
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { limit, offset, faq } = pageParams(req.query);
  // Nothing about a draft or archived product is public (#371 review, L6).
  await assertPublishedProduct(req.scope, req.params.id!);
  const [rows, count] = await reviewsService(req.scope).listAndCountProductQuestions(
    { product_id: req.params.id!, status: "published", ...(faq ? { show_in_faq: true } : {}) },
    { order: { answered_at: "DESC" }, take: limit, skip: offset },
  );
  res.json({ questions: rows.map(questionView), count, limit, offset });
}

/**
 * POST /store/products/:id/questions {question}: a signed-in customer asks about a published
 * product. Guests cannot ask: an account keeps spam out and no unverified contact is stored
 * (issue 903). The question shows on the page once staff answered it. A customer staff blocked
 * gets a plain 400 (issue 326).
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof StoreQuestionBody>>,
  res: MedusaResponse,
) {
  const product_id = req.params.id!;
  const customer_id = req.auth_context.actor_id;
  await assertPublishedProduct(req.scope, product_id);
  await assertNotBlocked(req.scope, customer_id);
  await reviewsService(req.scope).createProductQuestions({
    product_id,
    customer_id,
    question: req.validatedBody.question,
    author_name: await customerPublicName(req.scope, customer_id),
  });
  res.status(201).json({ ok: true });
}
