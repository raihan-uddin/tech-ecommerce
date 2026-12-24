import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { unsettledPayments } from "../../../lib/payments/unsettled-payments";

/**
 * GET /admin/unsettled-payments (`orders.view`): money a gateway took that no order counts, and
 * that is not refunded yet, `{payments: [...]}`. A payment without an order is listed 15 minutes
 * after it was taken: a late notification from the gateway may still place the order.
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  res.json({ payments: await unsettledPayments() });
}
