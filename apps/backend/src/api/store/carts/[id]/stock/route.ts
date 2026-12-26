import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { cartLineIssues } from "../../../../../lib/cart-stock-issues";

/**
 * GET /store/carts/:id/stock (issue 1775): the lines there is too little stock for, by the rule
 * the checkout uses, so the cart page never blocks a cart that can be ordered. An empty list = the
 * cart can be ordered as it is. Each line: `id`, `state` ("out" | "short"), and for low stock
 * `left` (how many there are) and `max` (how many this line can have); `shared` when a builder
 * package ("package") or another product in the cart ("cart") takes from the same stock. No count
 * is given where the product page shows none. 404 for an unknown cart. Reads only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ lines: await cartLineIssues(req.scope, req.params.id!) });
}
