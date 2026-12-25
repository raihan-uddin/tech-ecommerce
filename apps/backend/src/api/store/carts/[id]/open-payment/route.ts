import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { openPaymentState } from "../../../../../lib/cart-owner";

/**
 * GET /store/carts/:id/open-payment: asks the gateway about the payment that is open for the cart,
 * before the shopper is shown a way to pay it (issue 1887).
 *
 * 200 `{ status }` (`OpenPaymentState`, lib/cart-owner.ts): `open`, `settled` or `unknown`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ status: await openPaymentState(req.scope, req.params.id!) });
}
