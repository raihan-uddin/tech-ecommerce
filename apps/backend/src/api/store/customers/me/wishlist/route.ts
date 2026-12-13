import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { addToWishlist, listWishlist } from "../../../../../lib/wishlist";

export const StoreAddWishlist = z
  .object({ variant_ids: z.array(z.string().trim().min(1).max(100)).min(1).max(50) })
  .strict();

/**
 * GET /store/customers/me/wishlist: the signed-in customer's own saved products, newest first
 * (issue 196): `{items: [{id, variant_id, product_id, added_amount, created_at, product}]}`.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.json({ items: await listWishlist(req.scope, req.auth_context.actor_id) });
}

/**
 * POST /store/customers/me/wishlist {variant_ids}: save one product (the heart) or a guest's list
 * at sign-in; already saved ones are skipped. Answers with the whole list.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof StoreAddWishlist>>,
  res: MedusaResponse,
) {
  const customerId = req.auth_context.actor_id;
  await addToWishlist(req.scope, customerId, req.validatedBody.variant_ids);
  res.json({ items: await listWishlist(req.scope, customerId) });
}
