import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { refuseCart, renewCart } from "../../../../../lib/cart-owner";

/**
 * POST /store/carts/:id/renew: for a shopper whose browser still holds another customer's cart
 * (409 `cart_not_yours`), a cart of their own with the same products. No body.
 *
 * 200 `{ cart_id, lines, skipped, total_changed }` (`RenewedCart`, lib/cart-owner.ts). A cart that
 * is already the shopper's comes back with its own id. 409 `cart_paying` while a gateway payment
 * for it is open or taken, `cart_paid` when that payment became an order; 404 when there is no such
 * cart, or it became an order without one; 409 `cart_busy` (type `conflict`) while a checkout of
 * the cart is still running (issue 2156).
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const renewed = await renewCart(req.scope, req.params.id!, req.auth_context?.actor_id);
  if (typeof renewed === "string") return refuseCart(res, req.params.id!, renewed);
  res.json(renewed);
}
