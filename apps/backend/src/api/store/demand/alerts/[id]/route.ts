import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../../../../../modules/demand";
import type DemandModuleService from "../../../../../modules/demand/service";
import { revalidateWaitingCount } from "../../../../../lib/waiting-count";

/**
 * DELETE /store/demand/alerts/:id: the signed-in customer cancels one of their **own** waiting
 * alerts (issue 925). Anyone else's alert, an unknown id or an alert that is no longer waiting
 * answers 404, so alert ids reveal nothing. One conditional write: an alert the back-in-stock
 * job has just claimed (`sending`) is not cancelled under it.
 */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const updated = await req.scope.resolve<DemandModuleService>(DEMAND_MODULE).updateStockAlerts({
    selector: { id, customer_id: req.auth_context.actor_id, status: "active" },
    data: { status: "cancelled" },
  });
  if (!updated.length) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Alert not found");
  await revalidateWaitingCount(req.scope, [updated[0]!.product_id]); // issue 817
  res.json({ id, object: "stock_alert", deleted: true });
}
