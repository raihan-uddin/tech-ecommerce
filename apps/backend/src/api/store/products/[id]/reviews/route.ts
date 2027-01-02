import type {
  AuthenticatedMedusaRequest,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import {
  assertNotBlocked,
  assertPublishedProduct,
  customerPublicName,
  hasBought,
  pageParams,
  reviewsService,
  reviewView,
  type StoreReviewBody,
} from "../../../../../lib/reviews";

/**
 * GET /store/products/:id/reviews?limit&offset: the product's **approved** reviews, newest first,
 * with the rating summary (average, count, reviews per star). Public. Holds the reviewer's public
 * name only ("Rahim U."), never an id, email or phone.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { limit, offset } = pageParams(req.query);
  const product_id = req.params.id!;
  // Nothing about a draft or archived product is public (#371 review, L6).
  await assertPublishedProduct(req.scope, product_id);
  const service = reviewsService(req.scope);
  const [[rows, count], summary] = await Promise.all([
    service.listAndCountProductReviews(
      { product_id, status: "approved" },
      { order: { created_at: "DESC" }, take: limit, skip: offset },
    ),
    service.ratingSummary(product_id),
  ]);
  res.json({ reviews: rows.map(reviewView), count, limit, offset, summary });
}

/**
 * POST /store/products/:id/reviews {rating, title?, text}: the signed-in customer writes or
 * edits their **own** review (one per product). 403 unless one of their orders with the product
 * was delivered. A new or edited review is `pending` until staff approve it; an edit also drops
 * the staff reply, which answered the old text.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof StoreReviewBody>>,
  res: MedusaResponse,
) {
  const product_id = req.params.id!;
  const customer_id = req.auth_context.actor_id;
  if (!(await hasBought(req.scope, customer_id, product_id))) {
    throw new MedusaError(
      MedusaError.Types.FORBIDDEN,
      "Only customers who received this product can review it.",
    );
  }
  await assertNotBlocked(req.scope, customer_id); // issue 326: a plain 400
  const { rating, title, text } = req.validatedBody;
  const service = reviewsService(req.scope);
  const data = {
    rating,
    title: title || null,
    text,
    author_name: await customerPublicName(req.scope, customer_id),
    status: "pending" as const,
    reply: null,
    replied_at: null,
  };
  const own = () => service.listProductReviews({ product_id, customer_id }, { take: 1 });
  let [existing] = await own();
  let review;
  if (!existing) {
    try {
      review = await service.createProductReviews({ product_id, customer_id, ...data });
    } catch (e) {
      // Two submits at once: the unique index refused the second one, so edit the first.
      [existing] = await own();
      if (!existing) throw e;
    }
  }
  if (existing) {
    // Under the row's lock: an edit and a staff change of it run one after another (issue 427).
    ({ row: review } = await service.changeReview(existing.id, undefined, () => ({
      before: {},
      change: data,
    })));
  }
  res.status(existing ? 200 : 201).json({ review: { ...reviewView(review!), status: "pending" } });
}
