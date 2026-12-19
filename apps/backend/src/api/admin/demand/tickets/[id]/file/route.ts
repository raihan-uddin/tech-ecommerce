import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../../../../../../modules/demand";
import type DemandModuleService from "../../../../../../modules/demand/service";

/**
 * GET /admin/demand/tickets/:id/file (`demand.view` and `customers.view`, #851). A short-lived
 * redirect to the private file. The storage key is not part of the URL, and the route does not
 * return it. Roles that can see the demand board but not customer details get 403.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const ticket = await req.scope
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .retrieveContactTicket(req.params.id!);
  const key = ticket.attachment_key;
  if (!key) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This ticket has no file.");
  }
  const file = await req.scope.resolve(Modules.FILE).retrieveFile(key);
  if (!file?.url) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This ticket has no file.");
  }
  res.redirect(302, file.url);
}
