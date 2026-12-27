import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { cancelOpenPayment } from "../../../../../lib/cart-owner";

/**
 * POST /store/carts/:id/cancel-payment: the shopper gives up the payment that is open for their
 * cart, so that the cart can be changed again (issue 1887). No body.
 *
 * 200 `{ status }` (`CancelledPayment`, lib/cart-owner.ts): `cancelled`, `cancelled_paid`, `paid`,
 * `ordered` or `unknown`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.json({ status: await cancelOpenPayment(req.scope, req.params.id!) });
}
