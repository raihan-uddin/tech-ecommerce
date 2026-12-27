import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { linesWithoutStock, packingPlan, takesReserved } from "../../../../../lib/packing-location";
import { outsideOwnLocation, staffAccess } from "../../../../../lib/rbac/guard";

/**
 * GET /admin/orders/:id/packing-locations (`orders.view`, issue 1779): the lines still to pack
 * with the stock locations they are reserved at, those locations, and the location Medusa's own
 * "Create fulfillment" form starts with. `editable: false`: staff limited to another location
 * cannot pack there (the server refuses it either way).
 * → { lines: [{id, title, quantity, requires_shipping, location_ids}],
 *     locations: [{id, name (null: deleted), editable}], form_location_id,
 *     takes_reserved: packing it needs staff's yes, because it takes pieces of another order;
 *     `uses_reserved`: they gave it,
 *     without_stock: titles of its lines whose reserved pieces are not all there (issue 2169),
 *     those with their own `short` left out }
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const plan = await packingPlan(req.scope, req.params.id!);
  if (!plan) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  const access = staffAccess(req);
  const [taking, waiting] = await Promise.all([
    takesReserved(req.scope, req.params.id!, plan.lines),
    linesWithoutStock(req.scope),
  ]);
  res.json({
    ...plan,
    takes_reserved: taking === "may_allow",
    without_stock: plan.uses_reserved
      ? []
      : plan.lines.filter((l) => !l.short && waiting.has(l.id)).map((l) => l.title),
    locations: plan.locations.map((l) => ({ ...l, editable: !outsideOwnLocation(access, l.id) })),
  });
}
