import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { hasBought, ownStatus, reviewsService, reviewView } from "../../../../../../lib/reviews";

/**
 * GET /store/products/:id/reviews/mine: for the signed-in customer, whether they may review the
 * product (`can_review`: one of their orders with it was delivered) and their own review in any
 * status, so the page can show "waiting for approval" and prefill the edit form. A review staff hid
 * reads as `rejected`.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const product_id = req.params.id!;
  const customer_id = req.auth_context.actor_id;
  const [can_review, [own]] = await Promise.all([
    hasBought(req.scope, customer_id, product_id),
    reviewsService(req.scope).listProductReviews({ product_id, customer_id }, { take: 1 }),
  ]);
  res.json({
    can_review,
    review: own ? { ...reviewView(own), status: ownStatus(own.status) } : null,
  });
}
