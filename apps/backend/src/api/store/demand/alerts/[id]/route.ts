import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../../../../../modules/demand";
import type DemandModuleService from "../../../../../modules/demand/service";

/**
 * DELETE /store/demand/alerts/:id: the signed-in customer cancels one of their **own** waiting
 * alerts (issue 925). Anyone else's alert, an unknown id or an alert that is no longer waiting
 * answers 404, so alert ids reveal nothing.
 */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const demand = req.scope.resolve<DemandModuleService>(DEMAND_MODULE);
  const [alert] = await demand.listStockAlerts(
    { id: req.params.id, customer_id: req.auth_context.actor_id, status: "active" },
    { take: 1 },
  );
  if (!alert) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Alert not found");
  await demand.updateStockAlerts({ id: alert.id, status: "cancelled" });
  res.json({ id: alert.id, object: "stock_alert", deleted: true });
}
