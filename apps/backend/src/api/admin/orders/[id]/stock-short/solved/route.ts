import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../../lib/audit/actor";
import { withOrderMetadataLock } from "../../../../../../lib/order-metadata";
import { STOCK_SHORT_SOLVED } from "../../../../../../lib/stock-short";
import { markShortOrderWorkflow } from "../../../../../../workflows/orders/mark-short-order";

/**
 * POST /admin/orders/:id/stock-short/solved (`orders.edit`): the stock that was missing when this
 * paid order was placed is dealt with (issue 2169): the notice and the customer's message go. It
 * does not let the order take reserved pieces. Written with the staff member and the time;
 * audited once. 400 when nothing was missing.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const order_id = req.params.id!;
  const { result } = await withOrderMetadataLock(req.scope, order_id, () =>
    markShortOrderWorkflow(req.scope).run({
      input: { order_id, actor: auditActor(req), mark: STOCK_SHORT_SOLVED },
    }),
  );
  res.json({ order_id, stock_short_solved: result });
}
