import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../../../../../modules/demand";
import type DemandModuleService from "../../../../../modules/demand/service";

/**
 * DELETE /store/demand/price-alerts/:id: the signed-in customer cancels one of their **own**
 * waiting price alerts (issue 905). Anyone else's alert, an unknown id or an alert that is no
 * longer waiting answers 404, as for stock alerts. One conditional write.
 */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const updated = await req.scope.resolve<DemandModuleService>(DEMAND_MODULE).updatePriceAlerts({
    selector: { id, customer_id: req.auth_context.actor_id, status: "active" },
    data: { status: "cancelled" },
  });
  if (!updated.length) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Alert not found");
  res.json({ id, object: "price_alert", deleted: true });
}
