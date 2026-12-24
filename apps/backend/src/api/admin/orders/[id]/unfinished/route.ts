import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { isUnfinished } from "../../../../../lib/unfinished-orders";

/**
 * GET /admin/orders/:id/unfinished (`orders.view`): `{unfinished}`, true when the checkout did not
 * finish this order, so that staff call the customer before they pack it (issue 1976).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ unfinished: await isUnfinished(req.scope, req.params.id!) });
}
