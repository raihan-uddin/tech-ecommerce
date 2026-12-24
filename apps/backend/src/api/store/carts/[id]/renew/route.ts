import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { CART_PAYING, renewCart } from "../../../../../lib/cart-owner";

/**
 * POST /store/carts/:id/renew: for a shopper whose browser still holds another customer's cart
 * (409 `cart_not_yours`), a cart of their own with the same products. No body.
 *
 * 200 `{ cart_id, lines, skipped, total_changed }` (`RenewedCart`, lib/cart-owner.ts). A cart that
 * is already the shopper's comes back with its own id. 409 `cart_paying` while a gateway payment
 * for it is open or taken; 404 when there is no such cart or it became an order.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const renewed = await renewCart(req.scope, req.params.id!, req.auth_context?.actor_id);
  if (renewed === "gone") throw new MedusaError(MedusaError.Types.NOT_FOUND, "Cart not found");
  if (renewed === "paying") {
    res.status(409).json({ type: "not_allowed", code: "cart_paying", message: CART_PAYING });
    return;
  }
  res.json(renewed);
}
