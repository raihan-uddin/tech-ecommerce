import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { refundsByHand } from "../../../../../lib/payments/gateway-refunds";
import { unsettledOf } from "../../../../../lib/payments/unsettled-payments";

/**
 * GET /admin/orders/:id/refunds-by-hand (`orders.view`): the order's payments whose refund staff
 * must send from the gateway's merchant panel, `{payments: [{gateway, reference}]}`. The
 * reference is the order id the panel shows; empty while the gateway's API sends refunds.
 * `unsettled`: online money of the order that it does not count, in taka (0 = none).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const unsettled = (await unsettledOf([id])).get(id) ?? 0;
  res.json({ payments: await refundsByHand(id), unsettled });
}
