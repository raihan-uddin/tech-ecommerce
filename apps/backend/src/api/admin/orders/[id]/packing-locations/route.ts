import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { packingPlan } from "../../../../../lib/packing-location";
import { outsideOwnLocation, staffAccess } from "../../../../../lib/rbac/guard";

/**
 * GET /admin/orders/:id/packing-locations (`orders.view`, issue 1779): the lines still to pack
 * with the stock locations they are reserved at, those locations, and the location Medusa's own
 * "Create fulfillment" form starts with. `editable: false`: staff limited to another location
 * cannot pack there (the server refuses it either way).
 * → { lines: [{id, title, quantity, requires_shipping, location_ids}],
 *     locations: [{id, name (null: deleted), editable}], form_location_id }
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const plan = await packingPlan(req.scope, req.params.id!);
  if (!plan) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  const access = staffAccess(req);
  res.json({
    ...plan,
    locations: plan.locations.map((l) => ({ ...l, editable: !outsideOwnLocation(access, l.id) })),
  });
}
