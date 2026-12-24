import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import { refuseCart } from "../../../../../lib/cart-owner";
import { checkCartPrices, type CartPricesBody } from "../../../../../lib/cart-price";

/**
 * POST /store/carts/:id/prices `{ seen?: { items_total, lines: { [line_id]: unit_price } } }`
 * (issue 1814): puts today's prices on the cart just before an order, and compares them with what
 * the checkout page showed. 200 `{ items_total }` when it is the same; else 409 `price_changed`
 * or `lines_unavailable` (src/lib/cart-price.ts). 409 `cart_paying`: the money is already taken.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CartPricesBody>>,
  res: MedusaResponse,
) {
  const id = req.params.id!;
  const answer = await checkCartPrices(req.scope, id, req.validatedBody.seen);
  if (!answer) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Cart not found");
  if (answer === "paid") return refuseCart(res, id, "paying");
  res.status(answer.status).json(answer.body);
}
