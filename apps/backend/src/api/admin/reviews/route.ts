import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { REVIEWS_MODULE } from "../../../modules/reviews";
import { REVIEW_STATUSES } from "../../../modules/reviews/models/review";
import type ReviewsModuleService from "../../../modules/reviews/service";
import { likePattern, listParams, productIdsMatching } from "../demand/helpers";
import { withProduct } from "./helpers";

export const REVIEW_FIELDS = [
  "id",
  "product_id",
  "author_name",
  "rating",
  "title",
  "text",
  "status",
  "reply",
  "replied_at",
  "created_at",
  "updated_at",
] as const;

/**
 * GET /admin/reviews?status&q&limit&offset (`reviews.moderate`, issue 903): newest first.
 * `status` may be a comma list. `q` matches the review text, its title or the product. Rows hold
 * the public name only, no customer id or contact details.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { status, q, limit, offset } = listParams(req.query, REVIEW_STATUSES);
  const filters: Record<string, unknown> = status ? { status } : {};
  if (q) {
    const like = likePattern(q);
    filters.$or = [
      { text: { $ilike: like } },
      { title: { $ilike: like } },
      { product_id: await productIdsMatching(req.scope, q) }, // [] matches nothing
    ];
  }
  const [rows, count] = await req.scope
    .resolve<ReviewsModuleService>(REVIEWS_MODULE)
    .listAndCountProductReviews(filters, {
      select: [...REVIEW_FIELDS],
      order: { created_at: "DESC" },
      take: limit,
      skip: offset,
    });
  res.json({ reviews: await withProduct(req.scope, rows), count, limit, offset });
}
