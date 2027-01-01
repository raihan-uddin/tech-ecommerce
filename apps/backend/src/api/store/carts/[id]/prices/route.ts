import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { refuseCart } from "../../../../../lib/cart-owner";
import { checkCartPrices, type CartPricesBody } from "../../../../../lib/cart-price";

/**
 * POST /store/carts/:id/prices `{ seen?: { items_total, lines: { [line_id]: unit_price },
 * installations?: { [package_id]: amount } } }`
 * (issue 1814): puts today's prices on the cart just before an order, and compares them with what
 * the checkout page showed. 200 `{ items_total }` when it is the same; else 409 `price_changed`
 * or `lines_unavailable` (src/lib/cart-price.ts). 404 `no_open_cart`: unknown or ordered already. 409 `cart_paying`: the money is already taken.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CartPricesBody>>,
  res: MedusaResponse,
) {
  const id = req.params.id!;
  const answer = await checkCartPrices(req.scope, id, req.validatedBody.seen);
  if (!answer) {
    // The code tells the shop this 404 from one of a backend that does not have this route.
    return void res
      .status(404)
      .json({ type: "not_found", code: "no_open_cart", message: "Cart not found" });
  }
  if (answer === "paid") return refuseCart(res, id, "paying");
  res.status(answer.status).json(answer.body);
}
