import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { DEMAND_MODULE } from "../../../../modules/demand";
import type DemandModuleService from "../../../../modules/demand/service";

/**
 * GET /admin/demand/summary (`demand.view`, #322):
 * {alerts_active, requests_open, requests_called, created_last_7d (alerts + requests)}.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json(await req.scope.resolve<DemandModuleService>(DEMAND_MODULE).summary());
}
