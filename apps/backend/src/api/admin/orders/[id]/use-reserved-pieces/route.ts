import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../lib/audit/actor";
import { withOrderMetadataLock } from "../../../../../lib/order-metadata";
import { packingPlan, takesReserved } from "../../../../../lib/packing-location";
import { USE_RESERVED } from "../../../../../lib/stock-short";
import { markShortOrderWorkflow } from "../../../../../workflows/orders/mark-short-order";

/**
 * POST /admin/orders/:id/use-reserved-pieces (`orders.edit`): this order may be packed with pieces
 * that other orders have reserved (issue 2169); those orders then wait. Written with the staff
 * member and the time; audited once. 400 when packing it takes nothing
 * from another order, or there are too few pieces even then.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const order_id = req.params.id!;
  const { result } = await withOrderMetadataLock(req.scope, order_id, async () => {
    const plan = await packingPlan(req.scope, order_id);
    if (!plan) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
    // A second press gets the first answer.
    if (
      !plan.uses_reserved &&
      (await takesReserved(req.scope, order_id, plan.lines)) !== "may_allow"
    ) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Nothing was changed: this order does not need pieces reserved for another order, or there are not enough of them.",
      );
    }
    return markShortOrderWorkflow(req.scope).run({
      input: { order_id, actor: auditActor(req), mark: USE_RESERVED },
    });
  });
  res.json({ order_id, use_reserved_pieces: result });
}
