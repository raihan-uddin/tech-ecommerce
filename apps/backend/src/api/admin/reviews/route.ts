import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { REVIEWS_MODULE } from "../../../modules/reviews";
import { REVIEW_STATUSES } from "../../../modules/reviews/models/review";
import type ReviewsModuleService from "../../../modules/reviews/service";
import { likePattern, listParams, productIdsMatching } from "../demand/helpers";
import { staffAuthor, withAuthorBlocked, withProduct } from "./helpers";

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
 * no customer id, and a name that is an email, a phone number or an id only with `customers.view`
 * (`staffAuthor`); `author_blocked` says whether the author is on the block list (issue 326).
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
  const service = req.scope.resolve<ReviewsModuleService>(REVIEWS_MODULE);
  const [rows, count] = await service.listAndCountProductReviews(filters, {
    select: [...REVIEW_FIELDS, "customer_id"],
    order: { created_at: "DESC" },
    take: limit,
    skip: offset,
  });
  const reviews = await withProduct(req.scope, await withAuthorBlocked(service, rows));
  res.json({ reviews: reviews.map((r) => staffAuthor(req, r)), count, limit, offset });
}
