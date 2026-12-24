import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { staffNotes } from "../../../lib/payments/staff-notes";
import { unclearRefunds } from "../../../lib/payments/unclear-refunds";
import { unsettledPayments } from "../../../lib/payments/unsettled-payments";

/**
 * GET /admin/unsettled-payments (`orders.view`): everything about online money that waits for
 * staff.
 *
 * - `payments`: money a gateway took that no order needs, and that is not refunded yet: no order,
 *   an order paid in another way, or a cancelled order. A payment without an order is listed 15
 *   minutes after it was taken: a late notification from the gateway may still place the order.
 * - `unclear_refunds`: refunds the gateway never confirmed, and those it sent that the shop could
 *   not save (`refund_reference` is set).
 * - `notes`: paid orders that are short of stock, and payments the shop could not save.
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  const [payments, unclear_refunds, notes] = await Promise.all([
    unsettledPayments(),
    unclearRefunds(),
    staffNotes(),
  ]);
  res.json({ payments, unclear_refunds, notes });
}
