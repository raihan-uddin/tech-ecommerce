import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { REVIEWS_MODULE } from "../../../modules/reviews";
import { QUESTION_STATUSES } from "../../../modules/reviews/models/review";
import type ReviewsModuleService from "../../../modules/reviews/service";
import { likePattern, listParams, productIdsMatching } from "../demand/helpers";
import { withProduct } from "../reviews/helpers";

export const QUESTION_FIELDS = [
  "id",
  "product_id",
  "author_name",
  "question",
  "status",
  "answer",
  "answered_at",
  "created_at",
] as const;

/**
 * GET /admin/questions?status&q&limit&offset (`reviews.moderate`, issue 903): newest first.
 * `status` may be a comma list. `q` matches the question, the answer or the product. Rows hold
 * the public name only, no customer id or contact details.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { status, q, limit, offset } = listParams(req.query, QUESTION_STATUSES);
  const filters: Record<string, unknown> = status ? { status } : {};
  if (q) {
    const like = likePattern(q);
    filters.$or = [
      { question: { $ilike: like } },
      { answer: { $ilike: like } },
      { product_id: await productIdsMatching(req.scope, q) }, // [] matches nothing
    ];
  }
  const [rows, count] = await req.scope
    .resolve<ReviewsModuleService>(REVIEWS_MODULE)
    .listAndCountProductQuestions(filters, {
      select: [...QUESTION_FIELDS],
      order: { created_at: "DESC" },
      take: limit,
      skip: offset,
    });
  res.json({ questions: await withProduct(req.scope, rows), count, limit, offset });
}
