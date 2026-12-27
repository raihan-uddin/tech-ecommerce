import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { openPaymentState } from "../../../../../lib/cart-owner";
import { reopenFailedPayment } from "../../../../../lib/payments/failed-payment";

/**
 * GET /store/carts/:id/open-payment: asks the gateway about the payment that is open for the cart,
 * before the shopper is shown a way to pay it (issue 1887).
 *
 * A payment that failed is asked about once more, and is open again unless it still failed.
 *
 * 200 `{ status }` (`OpenPaymentState`, lib/cart-owner.ts): `open`, `settled` or `unknown`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  await reopenFailedPayment(req.scope, req.params.id!);
  res.json({ status: await openPaymentState(req.scope, req.params.id!) });
}
