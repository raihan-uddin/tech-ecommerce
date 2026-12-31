import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { orderOpenPoints } from "../../../../../lib/customer-open-points";
import { conflict } from "../../../customers/[id]/erase/route";

/**
 * GET /admin/orders/:id/open-points (Owner only, issue 2059): what to read before the personal data
 * of an order without a customer record is erased. The answer of
 * GET /admin/customers/:id/open-points for this order, and `other_orders`: the orders with the same
 * mobile as `{id, display_id, name, city}`, which the erase leaves alone. 409 when it has a customer.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ open_points: await orderOpenPoints(req.scope, req.params.id!) });
  } catch (err) {
    if (!(err instanceof MedusaError) || err.type !== MedusaError.Types.CONFLICT) throw err;
    conflict(res, err.message);
  }
}
