import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { listWishlist, removeFromWishlist } from "../../../../../../lib/wishlist";

/**
 * DELETE /store/customers/me/wishlist/:variant_id: removes the product from the signed-in
 * customer's own list (issue 196). Not on the list is not an error. Answers with the whole list.
 */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const customerId = req.auth_context.actor_id;
  await removeFromWishlist(req.scope, customerId, req.params.variant_id!);
  res.json({ items: await listWishlist(req.scope, customerId) });
}
