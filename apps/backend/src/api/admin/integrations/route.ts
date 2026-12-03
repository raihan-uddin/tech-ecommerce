import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { INTEGRATIONS_MODULE } from "../../../modules/integrations";
import type IntegrationsModuleService from "../../../modules/integrations/service";

/** GET /admin/integrations (`integrations.keys.view_status`): status only, secrets never shown. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = req.scope.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
  res.json({ integrations: await service.listViews() });
}
