import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { refundsByHand } from "../../../../../lib/payments/gateway-refunds";

/**
 * GET /admin/orders/:id/refunds-by-hand (`orders.view`): the order's payments whose refund staff
 * must send from the gateway's merchant panel, `{payments: [{gateway, reference}]}`. The
 * reference is the order id the panel shows; empty while the gateway's API sends refunds.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ payments: await refundsByHand(req.params.id!) });
}
